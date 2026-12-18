require('dotenv').config();
const path = require('path');
const express = require('express');
const pool = require('./db');
const reports = require('./reports');

const app = express();

// Optional password protection (HTTP Basic Auth). Enabled when APP_PASSWORD is set.
if (process.env.APP_PASSWORD) {
  const crypto = require('crypto');
  const expected = Buffer.from(process.env.APP_PASSWORD);
  app.use((req, res, next) => {
    const [scheme, encoded] = (req.headers.authorization || '').split(' ');
    const password = scheme === 'Basic' ? Buffer.from(encoded || '', 'base64').toString().split(':').slice(1).join(':') : '';
    const given = Buffer.from(password);
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return next();
    res.set('WWW-Authenticate', 'Basic realm="Attendance & Mess Manager"').status(401).send('Login required.');
  });
}

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ['Present', 'Absent', 'Leave', 'Holiday', 'Week Off'];

// Wraps async handlers so errors reach the error middleware.
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function requireDate(value, name = 'date') {
  if (!DATE_RE.test(value || '')) throw badRequest(`Invalid ${name}. Use YYYY-MM-DD.`);
  return value;
}

function requireRange(query) {
  const from = requireDate(query.from, 'from');
  const to = requireDate(query.to, 'to');
  if (from > to) throw badRequest('"from" must be before "to".');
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

/* ---------- Employees ---------- */

app.get('/api/employees', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM employees ORDER BY active DESC, name');
  res.json(rows);
}));

app.post('/api/employees', wrap(async (req, res) => {
  const name = (req.body.name || '').trim();
  const empCode = (req.body.emp_code || '').trim();
  const company = (req.body.company || '').trim();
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
    for (const r of records) {
      if (!r.status) {
        await client.query('DELETE FROM attendance WHERE employee_id = $1 AND work_date = $2', [r.employee_id, date]);
        continue;
      }
      if (!STATUSES.includes(r.status)) throw badRequest(`Invalid status: ${r.status}`);
      await client.query(
        `INSERT INTO attendance (employee_id, work_date, status, in_time)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (employee_id, work_date)
         DO UPDATE SET status = EXCLUDED.status, in_time = EXCLUDED.in_time`,
        [r.employee_id, date, r.status, r.status === 'Present' && r.in_time ? r.in_time : null]
      );
    }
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
    for (const r of records) {
      await client.query(
        `INSERT INTO meals (employee_id, meal_date, breakfast, lunch, dinner)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (employee_id, meal_date)
         DO UPDATE SET breakfast = EXCLUDED.breakfast, lunch = EXCLUDED.lunch, dinner = EXCLUDED.dinner`,
        [r.employee_id, date, Boolean(r.breakfast), Boolean(r.lunch), Boolean(r.dinner)]
      );
    }
  });
  res.json({ saved: records.length });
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
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error.' });
});

// Start a local server only when run directly. On Vercel the app is exported as a function.
if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Server running at http://localhost:${port}`));
}

module.exports = app;
