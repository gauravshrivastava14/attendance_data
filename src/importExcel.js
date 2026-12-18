// Imports existing attendance or food Excel files into the database.
// Usage: npm run import -- "<file1.xlsx>" ["<file2.xlsx>" ...]
const ExcelJS = require('exceljs');
const pool = require('./db');

const cellText = (v) => {
  if (v == null) return '';
  if (typeof v === 'object' && 'result' in v) return String(v.result ?? '');
  if (typeof v === 'object' && v.richText) return v.richText.map((t) => t.text).join('');
  return String(v).trim();
};
const isoDate = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : null);
const timeText = (v) => (v instanceof Date ? v.toISOString().slice(11, 16) : null);
const isYes = (v) => cellText(v).toLowerCase() === 'yes';

function normalizeStatus(raw) {
  const s = raw.toLowerCase();
  if (!s) return null;
  if (s.includes('holiday')) return 'Holiday';
  if (s.startsWith('present')) return 'Present';
  if (s.startsWith('absent')) return 'Absent';
  if (s.startsWith('leave')) return 'Leave';
  if (s.includes('off')) return 'Week Off';
  return null;
}

// Header text -> column number map for row 1.
function headerMap(ws) {
  const map = {};
  ws.getRow(1).eachCell((c, col) => { map[cellText(c.value).toLowerCase()] = col; });
  return map;
}

async function findOrCreateEmployee(client, name, code) {
  if (code) {
    const { rows } = await client.query(
      `INSERT INTO employees (name, emp_code) VALUES ($1, $2)
       ON CONFLICT (emp_code) DO UPDATE SET name = employees.name RETURNING id`,
      [name, code]
    );
    return rows[0].id;
  }
  // No ID in the file: match by name prefix (sheet "Gaurav" -> "Gaurav Shrivastava").
  const { rows } = await client.query(
    'SELECT id FROM employees WHERE name ILIKE $1 ORDER BY id LIMIT 2',
    [`${name}%`]
  );
  if (rows.length === 1) return rows[0].id;
  if (rows.length > 1) throw new Error(`More than one employee matches "${name}". Rename the sheet to the full name.`);
  const created = await client.query(
    'INSERT INTO employees (name, emp_code) VALUES ($1, $2) RETURNING id',
    [name, `TEMP-${name.toUpperCase().replace(/\s+/g, '-')}`]
  );
  console.log(`  Created employee "${name}" with temporary ID. Update it later if needed.`);
  return created.rows[0].id;
}

async function importAttendance(client, ws, h) {
  let count = 0;
  const empCache = new Map();
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const name = cellText(row.getCell(h['employee name']).value);
    const code = cellText(row.getCell(h['employee id']).value);
    const date = isoDate(row.getCell(h['date']).value);
    const statusCol = Object.keys(h).find((k) => k.startsWith('status'));
    const status = normalizeStatus(cellText(row.getCell(h[statusCol]).value));
    if (!name || !date || !status) continue;

    const key = code || name;
    if (!empCache.has(key)) empCache.set(key, await findOrCreateEmployee(client, name, code));
    const inTime = h['in-time'] ? timeText(row.getCell(h['in-time']).value) : null;
    await client.query(
      `INSERT INTO attendance (employee_id, work_date, status, in_time) VALUES ($1, $2, $3, $4)
       ON CONFLICT (employee_id, work_date) DO UPDATE SET status = EXCLUDED.status, in_time = EXCLUDED.in_time`,
      [empCache.get(key), date, status, status === 'Present' ? inTime : null]
    );
    count++;
  }
  return count;
}

async function importMeals(client, ws, h) {
  const empId = await findOrCreateEmployee(client, ws.name.trim(), null);
  let count = 0;
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const date = isoDate(row.getCell(h['date']).value);
    if (!date) continue;
    await client.query(
      `INSERT INTO meals (employee_id, meal_date, breakfast, lunch, dinner) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (employee_id, meal_date)
       DO UPDATE SET breakfast = EXCLUDED.breakfast, lunch = EXCLUDED.lunch, dinner = EXCLUDED.dinner`,
      [empId, date, isYes(row.getCell(h['breakfast']).value), isYes(row.getCell(h['lunch']).value), isYes(row.getCell(h['dinner']).value)]
    );
    count++;
  }
  return count;
}

async function importFile(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const ws of wb.worksheets) {
      const h = headerMap(ws);
      if (h['employee id'] && h['date']) {
        console.log(`  [${ws.name}] attendance rows: ${await importAttendance(client, ws, h)}`);
      } else if (h['date'] && h['breakfast'] && h['lunch'] && h['dinner']) {
        console.log(`  [${ws.name}] meal rows: ${await importMeals(client, ws, h)}`);
      } else {
        console.log(`  [${ws.name}] skipped (unknown format)`);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.log('Usage: npm run import -- "<file.xlsx>" ...');
    process.exit(1);
  }
  for (const f of files) {
    console.log(`Importing ${f}`);
    await importFile(f);
  }
  await pool.end();
  console.log('Import done.');
}

main().catch((err) => {
  console.error('Import failed:', err.message);
  process.exit(1);
});
