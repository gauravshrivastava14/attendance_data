require('dotenv').config();
const path = require('path');
const express = require('express');
const pool = require('./db');
const reports = require('./reports');
const { securityHeaders, sameOriginWrites, requireLogin } = require('./security');

const app = express();

app.disable('x-powered-by');
app.use(securityHeaders(), requireLogin(), sameOriginWrites);
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;
const STATUSES = ['Present', 'Absent', 'Leave', 'Holiday', 'Week Off'];

// Wraps async handlers so errors reach the error middleware.
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function requireDate(value, name = 'date') {
  if (!DATE_RE.test(value || '') || Number.isNaN(Date.parse(value))) throw badRequest(`Invalid ${name}. Use YYYY-MM-DD.`);
  return value;
}

function requireRange(query) {
  const from = requireDate(query.from, 'from');
  const to = requireDate(query.to, 'to');
  if (from > to) throw badRequest('"from" must be before "to".');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > MAX_RANGE_DAYS) throw badRequest('Period cannot be longer than one year.');
  return { from, to };
}

// Runs fn inside a single transaction.
async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Saves one day for one employee. An empty status removes the entry.
async function saveAttendance(client, employeeId, date, { status, in_time: inTime }) {
  if (!status) {
    await client.query('DELETE FROM attendance WHERE employee_id = $1 AND work_date = $2', [employeeId, date]);
    return;
  }
  if (!STATUSES.includes(status)) throw badRequest(`Invalid status: ${status}`);
  await client.query(
    `INSERT INTO attendance (employee_id, work_date, status, in_time)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (employee_id, work_date)
     DO UPDATE SET status = EXCLUDED.status, in_time = EXCLUDED.in_time`,
    [employeeId, date, status, status === 'Present' && inTime ? inTime : null]
  );
}

async function saveMeals(client, employeeId, date, { breakfast, lunch, dinner }) {
  await client.query(
    `INSERT INTO meals (employee_id, meal_date, breakfast, lunch, dinner)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (employee_id, meal_date)
     DO UPDATE SET breakfast = EXCLUDED.breakfast, lunch = EXCLUDED.lunch, dinner = EXCLUDED.dinner`,
    [employeeId, date, Boolean(breakfast), Boolean(lunch), Boolean(dinner)]
  );
}

/* ---------- Employees ---------- */

app.get('/api/employees', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM employees ORDER BY active DESC, name');
  res.json(rows);
}));

app.post('/api/employees', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const empCode = String(req.body.emp_code || '').trim();
  const company = String(req.body.company || '').trim();
  if (!name || !empCode) throw badRequest('Name and Employee ID are required.');
  const { rows } = await pool.query(
    `INSERT INTO employees (name, emp_code, company)
     VALUES ($1, $2, COALESCE(NULLIF($3, ''), 'RAINWIRE SOLUTION PRIVATE LIMITED'))
     RETURNING *`,
    [name, empCode, company]
  );
  res.status(201).json(rows[0]);
}));

app.patch('/api/employees/:id', wrap(async (req, res) => {
  const { name, emp_code: empCode, active } = req.body;
  const { rows } = await pool.query(
    `UPDATE employees SET
       name     = COALESCE(NULLIF(TRIM($1), ''), name),
       emp_code = COALESCE(NULLIF(TRIM($2), ''), emp_code),
       active   = COALESCE($3, active)
     WHERE id = $4 RETURNING *`,
    [name ?? null, empCode ?? null, typeof active === 'boolean' ? active : null, Number(req.params.id)]
  );
  if (!rows.length) return res.status(404).json({ error: 'Employee not found.' });
  res.json(rows[0]);
}));

app.delete('/api/employees/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM employees WHERE id = $1', [Number(req.params.id)]);
  res.status(204).end();
}));

/* ---------- Attendance ---------- */

app.get('/api/attendance', wrap(async (req, res) => {
  const date = requireDate(req.query.date);
  const { rows } = await pool.query(
    `SELECT e.id AS employee_id, e.name, e.emp_code, a.status,
            TO_CHAR(a.in_time, 'HH24:MI') AS in_time
     FROM employees e
     LEFT JOIN attendance a ON a.employee_id = e.id AND a.work_date = $1
     WHERE e.active
     ORDER BY e.name`,
    [date]
  );
  res.json(rows);
}));

app.post('/api/attendance', wrap(async (req, res) => {
  const date = requireDate(req.body.date);
  const records = Array.isArray(req.body.records) ? req.body.records : [];
  await inTransaction(async (client) => {
    for (const r of records) await saveAttendance(client, r.employee_id, date, r);
  });
  res.json({ saved: records.length });
}));

/* ---------- Meals ---------- */

app.get('/api/meals', wrap(async (req, res) => {
  const date = requireDate(req.query.date);
  const { rows } = await pool.query(
    `SELECT e.id AS employee_id, e.name, e.emp_code,
            COALESCE(m.breakfast, FALSE) AS breakfast,
            COALESCE(m.lunch, FALSE) AS lunch,
            COALESCE(m.dinner, FALSE) AS dinner
     FROM employees e
     LEFT JOIN meals m ON m.employee_id = e.id AND m.meal_date = $1
     WHERE e.active
     ORDER BY e.name`,
    [date]
  );
  res.json(rows);
}));

app.post('/api/meals', wrap(async (req, res) => {
  const date = requireDate(req.body.date);
  const records = Array.isArray(req.body.records) ? req.body.records : [];
  await inTransaction(async (client) => {
    for (const r of records) await saveMeals(client, r.employee_id, date, r);
  });
  res.json({ saved: records.length });
}));

/* ---------- Monthly sheet (many days for one employee) ---------- */

app.post('/api/sheet', wrap(async (req, res) => {
  const employeeId = Number(req.body.employee_id);
  const days = Array.isArray(req.body.days) ? req.body.days : [];
  if (!employeeId) throw badRequest('Employee is required.');
  if (days.length > 31) throw badRequest('A sheet can have at most 31 days.');
  await inTransaction(async (client) => {
    for (const day of days) {
      const date = requireDate(day.date);
      await saveAttendance(client, employeeId, date, day);
      await saveMeals(client, employeeId, date, day);
    }
  });
  res.json({ saved: days.length });
}));

/* ---------- Records (all saved entries in a period) ---------- */

app.get('/api/records', wrap(async (req, res) => {
  const { from, to } = requireRange(req.query);
  const [attendance, meals] = await Promise.all([
    pool.query(
      `SELECT a.employee_id, e.name, e.emp_code, a.work_date AS date, a.status,
              TO_CHAR(a.in_time, 'HH24:MI') AS in_time
       FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.work_date BETWEEN $1 AND $2
       ORDER BY a.work_date DESC, e.name`,
      [from, to]
    ),
    pool.query(
      `SELECT m.employee_id, e.name, e.emp_code, m.meal_date AS date, m.breakfast, m.lunch, m.dinner
       FROM meals m JOIN employees e ON e.id = m.employee_id
       WHERE m.meal_date BETWEEN $1 AND $2 AND (m.breakfast OR m.lunch OR m.dinner)
       ORDER BY m.meal_date DESC, e.name`,
      [from, to]
    ),
  ]);
  res.json({ attendance: attendance.rows, meals: meals.rows });
}));

app.delete('/api/records/:type/:employeeId/:date', wrap(async (req, res) => {
  const tables = { attendance: ['attendance', 'work_date'], meals: ['meals', 'meal_date'] };
  const target = tables[req.params.type];
  if (!target) return res.status(404).json({ error: 'Unknown record type.' });
  const date = requireDate(req.params.date);
  await pool.query(
    `DELETE FROM ${target[0]} WHERE employee_id = $1 AND ${target[1]} = $2`,
    [Number(req.params.employeeId), date]
  );
  res.status(204).end();
}));

/* ---------- Documents ---------- */

const MAX_DOC_BYTES = 4 * 1024 * 1024; // Vercel limits request bodies to 4.5 MB.
const DOC_TYPES = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  csv: 'text/csv',
};
const PREVIEWABLE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

function docMeta(body) {
  const title = String(body.title || '').trim();
  if (!title) throw badRequest('Title is required.');
  const employeeId = Number(body.employee_id) || null;
  return { title: title.slice(0, 200), category: String(body.category || 'Other').trim().slice(0, 50), employeeId };
}

app.get('/api/documents', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT d.id, d.title, d.category, d.employee_id, e.name AS employee_name,
            d.file_name, d.mime_type, d.size_bytes, d.created_at
     FROM documents d LEFT JOIN employees e ON e.id = d.employee_id
     ORDER BY d.created_at DESC`
  );
  res.json(rows);
}));

// File is sent as the raw request body; details come in the query string.
app.post('/api/documents', express.raw({ type: '*/*', limit: MAX_DOC_BYTES }), wrap(async (req, res) => {
  const { title, category, employeeId } = docMeta(req.query);
  const fileName = path.basename(String(req.query.file_name || '')).slice(0, 200);
  const mime = DOC_TYPES[path.extname(fileName).slice(1).toLowerCase()];
  if (!mime) throw badRequest('File type not allowed. Use PDF, image, Word, Excel, TXT or CSV.');
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('File is empty.');

  const { rows } = await pool.query(
    `INSERT INTO documents (title, category, employee_id, file_name, mime_type, size_bytes, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [title, category, employeeId, fileName, mime, req.body.length, req.body]
  );
  res.status(201).json({ id: rows[0].id });
}));

app.get('/api/documents/:id/file', wrap(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT file_name, mime_type, data FROM documents WHERE id = $1',
    [Number(req.params.id)]
  );
  if (!rows.length) return res.status(404).json({ error: 'Document not found.' });
  const doc = rows[0];
  const inline = req.query.view === '1' && PREVIEWABLE.has(doc.mime_type);
  res.set({
    'Content-Type': doc.mime_type,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(doc.file_name)}`,
  });
  res.send(doc.data);
}));

app.patch('/api/documents/:id', wrap(async (req, res) => {
  const { title, category, employeeId } = docMeta(req.body);
  const { rowCount } = await pool.query(
    'UPDATE documents SET title = $1, category = $2, employee_id = $3 WHERE id = $4',
    [title, category, employeeId, Number(req.params.id)]
  );
  if (!rowCount) return res.status(404).json({ error: 'Document not found.' });
  res.status(204).end();
}));

app.delete('/api/documents/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM documents WHERE id = $1', [Number(req.params.id)]);
  res.status(204).end();
}));

/* ---------- Settings ---------- */

app.get('/api/settings', wrap(async (req, res) => {
  res.json(await reports.getSettings());
}));

app.put('/api/settings', wrap(async (req, res) => {
  const allowed = ['breakfast_rate', 'meal_rate', 'mess_name'];
  await inTransaction(async (client) => {
    for (const key of allowed) {
      if (req.body[key] === undefined) continue;
      await client.query(
        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
        [key, String(req.body[key]).trim()]
      );
    }
  });
  res.json(await reports.getSettings());
}));

/* ---------- Reports ---------- */

app.get('/api/bill', wrap(async (req, res) => {
  const { from, to } = requireRange(req.query);
  res.json(await reports.getBill(from, to));
}));

app.get('/api/export/:type', wrap(async (req, res) => {
  const { from, to } = requireRange(req.query);
  const builders = {
    attendance: reports.attendanceWorkbook,
    meals: reports.mealsWorkbook,
    bill: reports.billWorkbook,
  };
  const build = builders[req.params.type];
  if (!build) return res.status(404).json({ error: 'Unknown export type.' });

  const workbook = await build(from, to);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.type}_${from}_to_${to}.xlsx"`);
  await workbook.xlsx.write(res);
  res.end();
}));

/* ---------- Errors ---------- */

app.use((err, req, res, next) => {
  if (err.code === '23505') return res.status(409).json({ error: 'Employee ID already exists.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'File is too large. Maximum size is 4 MB.' });
  // Class 22 = invalid data, 23 = constraint violation: bad input, not a server fault.
  if (/^2[23]/.test(err.code || '')) return res.status(400).json({ error: 'Invalid data.' });
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error.' });
});

// Start a local server only when run directly. On Vercel the app is exported as a function.
if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  // Without a password, accept connections from this computer only.
  const host = process.env.APP_PASSWORD ? undefined : '127.0.0.1';
  app.listen(port, host, () => console.log(`Server running at http://localhost:${port}`));
}

module.exports = app;
