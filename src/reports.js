const ExcelJS = require('exceljs');
const pool = require('./db');

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };

// Every date string between from and to, inclusive.
function dateRange(from, to) {
  const dates = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    dates.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return dates;
}

const dayName = (iso) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
const toExcelDate = (iso) => new Date(`${iso}T00:00:00Z`);
// Excel sheet names: max 31 chars, no special characters.
const sheetName = (s) => s.replace(/[\\/*?:[\]]/g, '').slice(0, 31);

function styleHeader(row) {
  row.font = { bold: true };
  row.eachCell((c) => { c.fill = HEADER_FILL; });
}

async function getSettings() {
  const { rows } = await pool.query('SELECT key, value FROM settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

// Employees who are active or have any record in the range.
async function employeesInRange(table, dateCol, from, to) {
  const { rows } = await pool.query(
    `SELECT id, name, emp_code, company FROM employees e
     WHERE active OR EXISTS (
       SELECT 1 FROM ${table} t WHERE t.employee_id = e.id AND t.${dateCol} BETWEEN $1 AND $2)
     ORDER BY name`,
    [from, to]
  );
  return rows;
}

async function getBill(from, to) {
  const settings = await getSettings();
  const bRate = Number(settings.breakfast_rate) || 0;
  const mRate = Number(settings.meal_rate) || 0;
  const { rows } = await pool.query(
    `SELECT e.id, e.name, e.emp_code,
            COUNT(*) FILTER (WHERE m.breakfast)::int AS breakfast,
            (COUNT(*) FILTER (WHERE m.lunch) + COUNT(*) FILTER (WHERE m.dinner))::int AS lunch_dinner
     FROM employees e
     JOIN meals m ON m.employee_id = e.id AND m.meal_date BETWEEN $1 AND $2
     GROUP BY e.id
     HAVING COUNT(*) FILTER (WHERE m.breakfast OR m.lunch OR m.dinner) > 0
     ORDER BY e.name`,
    [from, to]
  );
  const items = rows.map((r) => {
    const breakfastAmount = r.breakfast * bRate;
    const mealAmount = r.lunch_dinner * mRate;
    return {
      ...r,
      total_meals: r.breakfast + r.lunch_dinner,
      breakfast_amount: breakfastAmount,
      meal_amount: mealAmount,
      total_amount: breakfastAmount + mealAmount,
    };
  });
  return {
    from,
    to,
    breakfast_rate: bRate,
    meal_rate: mRate,
    mess_name: settings.mess_name || '',
    items,
    grand_total_meals: items.reduce((s, i) => s + i.total_meals, 0),
    grand_total_amount: items.reduce((s, i) => s + i.total_amount, 0),
  };
}

async function attendanceWorkbook(from, to) {
  const employees = await employeesInRange('attendance', 'work_date', from, to);
  const { rows } = await pool.query(
    `SELECT employee_id, work_date, status, TO_CHAR(in_time, 'HH24:MI') AS in_time
     FROM attendance WHERE work_date BETWEEN $1 AND $2`,
    [from, to]
  );
  const map = new Map(rows.map((r) => [`${r.employee_id}|${r.work_date}`, r]));
  const dates = dateRange(from, to);
  const wb = new ExcelJS.Workbook();

  for (const emp of employees) {
    const ws = wb.addWorksheet(sheetName(`${emp.name} ${emp.emp_code}`));
    ws.columns = [
      { header: 'Sr No', width: 7 },
      { header: 'Employee Name', width: 24 },
      { header: 'Employee ID', width: 16 },
      { header: 'Date', width: 12, style: { numFmt: 'dd-mm-yyyy' } },
      { header: 'Days', width: 12 },
      { header: 'Status (Present/Absent/Leave)', width: 28 },
      { header: 'In-Time', width: 10 },
    ];
    styleHeader(ws.getRow(1));
    const counts = {};
    dates.forEach((d, i) => {
      const rec = map.get(`${emp.id}|${d}`);
      if (rec) counts[rec.status] = (counts[rec.status] || 0) + 1;
      ws.addRow([i + 1, emp.name, emp.emp_code, toExcelDate(d), dayName(d), rec?.status || '', rec?.in_time || '']);
    });
    ws.addRow([]);
    for (const [status, n] of Object.entries(counts)) {
      ws.addRow(['', '', '', '', 'Total', status, n]).font = { bold: true };
    }
  }
  if (!employees.length) wb.addWorksheet('Attendance').addRow(['No data']);
  return wb;
}

async function mealsWorkbook(from, to) {
  const employees = await employeesInRange('meals', 'meal_date', from, to);
  const { rows } = await pool.query(
    'SELECT employee_id, meal_date, breakfast, lunch, dinner FROM meals WHERE meal_date BETWEEN $1 AND $2',
    [from, to]
  );
  const map = new Map(rows.map((r) => [`${r.employee_id}|${r.meal_date}`, r]));
  const dates = dateRange(from, to);
  const yesNo = (v) => (v ? 'Yes' : 'No');
  const wb = new ExcelJS.Workbook();

  for (const emp of employees) {
    const ws = wb.addWorksheet(sheetName(emp.name));
    ws.columns = [
      { header: 'Date', width: 12, style: { numFmt: 'dd-mm-yyyy' } },
      { header: 'Day', width: 12 },
      { header: 'Breakfast', width: 11 },
      { header: 'Lunch', width: 9 },
      { header: 'Dinner', width: 9 },
      { header: 'Total Meal', width: 11 },
    ];
    styleHeader(ws.getRow(1));
    let total = 0;
    for (const d of dates) {
      const m = map.get(`${emp.id}|${d}`) || {};
      const count = [m.breakfast, m.lunch, m.dinner].filter(Boolean).length;
      total += count;
      ws.addRow([toExcelDate(d), dayName(d), yesNo(m.breakfast), yesNo(m.lunch), yesNo(m.dinner), count]);
    }
    ws.addRow(['', '', '', '', 'Total', total]).font = { bold: true };
  }
  if (!employees.length) wb.addWorksheet('Food').addRow(['No data']);
  return wb;
}

async function billWorkbook(from, to) {
  const bill = await getBill(from, to);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Mess Bill');
  ws.columns = [{ width: 7 }, { width: 26 }, { width: 16 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 22 }, { width: 14 }];

  ws.addRow([bill.mess_name]).font = { bold: true, size: 13 };
  ws.addRow(['MESS / FOOD EXPENSES']).font = { bold: true };
  ws.addRow([`Period: ${from} to ${to}`]);
  ws.addRow([]);
  styleHeader(ws.addRow([
    'S.No', 'Name', 'Employee ID', 'No. of Meals', `Breakfast (${bill.breakfast_rate})`,
    'Breakfast Amount', `Lunch / Dinner (${bill.meal_rate})`, 'Total Amount',
  ]));
  bill.items.forEach((i, idx) => {
    ws.addRow([
      idx + 1, i.name, i.emp_code, i.total_meals, i.breakfast,
      `${i.breakfast} x ${bill.breakfast_rate} = ${i.breakfast_amount}`,
      `${i.lunch_dinner} x ${bill.meal_rate} = ${i.meal_amount}`, i.total_amount,
    ]);
  });
  ws.addRow(['', 'GRAND TOTAL', '', bill.grand_total_meals, '', '', '', bill.grand_total_amount]).font = { bold: true };
  ws.addRow([]);
  ws.addRow([]);
  ws.addRow(['', 'Issued by: ______________', '', '', '', 'Verified by: ______________']);
  return wb;
}

module.exports = { getSettings, getBill, attendanceWorkbook, mealsWorkbook, billWorkbook };
