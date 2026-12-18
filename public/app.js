const $ = (id) => document.getElementById(id);
const STATUSES = ['Present', 'Absent', 'Leave', 'Holiday', 'Week Off'];
const MEALS = ['breakfast', 'lunch', 'dinner'];
const AVATAR_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const localIso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const today = () => localIso(new Date());
const money = (n) => `Rs ${Number(n || 0).toLocaleString('en-IN')}`;
let settings = { breakfast_rate: 0, meal_rate: 0 };

function toast(msg, type = 'ok') {
  const t = $('toast');
  t.textContent = msg;
  t.className = `show ${type}`;
  clearTimeout(t.timer);
  t.timer = setTimeout(() => { t.className = ''; }, 2500);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// Runs an async UI action and shows any error as a toast.
const safe = (fn) => (...args) => fn(...args).catch((err) => toast(err.message, 'error'));

function emptyRow(colspan, text = 'No active employees. Add them in the Employees tab.') {
  return `<tr><td colspan="${colspan}" class="empty">${text}</td></tr>`;
}

function personCell(name, code) {
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const hash = [...name].reduce((h, c) => h + c.charCodeAt(0), 0);
  return `<div class="person">
    <div class="avatar" style="background:${AVATAR_COLORS[hash % AVATAR_COLORS.length]}">${esc(initials)}</div>
    <div><div class="person-name">${esc(name)}</div><div class="person-code">${esc(code)}</div></div>
  </div>`;
}

/* ---------- Unsaved changes tracking ---------- */
const SAVE_BUTTONS = { attendance: ['attSave', 'Attendance'], meals: ['mealSave', 'Food List'], sheet: ['sheetSave', 'Sheet'] };
const dirty = { attendance: false, meals: false, sheet: false };
function setDirty(tab, value) {
  dirty[tab] = value;
  const [id, label] = SAVE_BUTTONS[tab];
  $(id).classList.toggle('dirty', value);
  $(id).textContent = value ? 'Save changes' : `Save ${label}`;
}
const confirmLeave = (tab) => !dirty[tab] || confirm('You have unsaved changes. Discard them?');
window.addEventListener('beforeunload', (e) => { if (Object.values(dirty).some(Boolean)) e.preventDefault(); });

/* ---------- Tabs ---------- */
const loaders = {};
function openTab(tab) {
  document.querySelectorAll('nav button, .tab').forEach((el) => el.classList.remove('active'));
  const button = document.querySelector(`nav button[data-tab="${tab}"]`);
  button.classList.add('active');
  $(tab).classList.add('active');
  history.replaceState(null, '', `#${tab}`);
  window.scrollTo(0, 0);
  button.scrollIntoView({ block: 'nearest', inline: 'center' }); // The mobile tab bar scrolls sideways.
  // Unsaved work stays on screen when the user comes back to a tab.
  if (!dirty[tab]) loaders[tab]?.();
}

// Opens the attendance or meals tab on a given day.
function openDay(tab, date) {
  $(tab === 'attendance' ? 'attDate' : 'mealDate').value = date;
  openTab(tab);
  if (dirty[tab]) loaders[tab]();
}

// Ctrl+S or Cmd+S saves the open tab.
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return;
  e.preventDefault();
  const button = SAVE_BUTTONS[document.querySelector('.tab.active').id];
  if (button) $(button[0]).click();
});
document.querySelectorAll('nav button').forEach((btn) => {
  btn.addEventListener('click', () => openTab(btn.dataset.tab));
});

// Month input value 'YYYY-MM' -> first and last date of that month.
function monthRange(value) {
  const [y, m] = value.split('-').map(Number);
  return { from: localIso(new Date(y, m - 1, 1)), to: localIso(new Date(y, m, 0)) };
}
const fmtDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', weekday: 'short' });

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return localIso(d);
};

/* ---------- Shared: date arrows and search ---------- */
document.querySelectorAll('[data-shift]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.target);
    input.value = addDays(input.value || today(), Number(btn.dataset.shift));
    input.dispatchEvent(new Event('change'));
  });
});

document.querySelectorAll('.search').forEach((box) => {
  box.addEventListener('input', () => {
    const q = box.value.trim().toLowerCase();
    document.querySelectorAll(`#${box.dataset.body} tr[data-search]`).forEach((tr) => {
      tr.hidden = q && !tr.dataset.search.includes(q);
    });
  });
});
const searchKey = (r) => esc(`${r.name} ${r.emp_code}`.toLowerCase());

/* ---------- Home ---------- */
loaders.home = safe(async () => {
  const date = today();
  const from = addDays(date, -6);
  const { from: monthStart } = monthRange(date.slice(0, 7));
  const [att, meals, bill, week] = await Promise.all([
    api(`/api/attendance?date=${date}`), api(`/api/meals?date=${date}`),
    api(`/api/bill?from=${monthStart}&to=${date}`), api(`/api/records?from=${from}&to=${date}`),
  ]);
  const hour = new Date().getHours();
  $('homeHello').textContent = `Good ${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}`;
  $('homeDate').textContent = fmtDate(date);

  const mealCount = (rows) => rows.reduce((sum, r) => sum + MEALS.filter((m) => r[m]).length, 0);
  const notMarked = att.filter((r) => !r.status).length;
  const mealsToday = mealCount(meals);
  $('hPresent').textContent = `${att.filter((r) => r.status === 'Present').length} / ${att.length}`;
  $('hNone').textContent = notMarked;
  $('hMeals').textContent = mealsToday;
  $('hBill').textContent = money(bill.grand_total_amount);
  $('qAtt').textContent = notMarked ? `${notMarked} not marked today` : 'Done for today';
  $('qMeal').textContent = mealsToday ? `${mealsToday} meals today` : 'Not filled today';

  const alert = $('homeAlert');
  alert.hidden = att.length > 0;
  alert.textContent = 'Start by adding your employees in the Employees tab.';

  $('homeWeek').innerHTML = Array.from({ length: 7 }, (_, i) => addDays(date, -i)).map((d) => {
    const present = week.attendance.filter((r) => r.date === d && r.status === 'Present').length;
    const marked = week.attendance.some((r) => r.date === d);
    const dayMeals = mealCount(week.meals.filter((r) => r.date === d));
    return `<div class="week-row">
      <b>${d === date ? 'Today' : fmtDate(d)}</b>
      <button type="button" class="pill ${marked ? 'Present' : ''}" data-open="attendance" data-date="${d}">${marked ? `${present} present` : 'Attendance pending'}</button>
      <button type="button" class="pill ${dayMeals ? 'dinner' : ''}" data-open="meals" data-date="${d}">${dayMeals ? `${dayMeals} meals` : 'No meals'}</button>
    </div>`;
  }).join('');
});

document.querySelectorAll('[data-go]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.go === 'attendance' || btn.dataset.go === 'meals') openDay(btn.dataset.go, today());
    else openTab(btn.dataset.go);
  });
});
$('homeWeek').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-open]');
  if (btn) openDay(btn.dataset.open, btn.dataset.date);
});

/* ---------- Attendance ---------- */
function updateAttStats() {
  const rows = [...document.querySelectorAll('#attBody tr[data-id]')];
  const count = (s) => rows.filter((tr) => tr.dataset.status === s).length;
  $('aTotal').textContent = rows.length;
  $('aPresent').textContent = count('Present');
  $('aAbsent').textContent = count('Absent');
  $('aLeave').textContent = count('Leave') + count('Holiday') + count('Week Off');
  $('aNone').textContent = count('');
}

function setStatus(tr, status) {
  tr.dataset.status = status;
  tr.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.v === status));
  const time = tr.querySelector('.time');
  time.disabled = status !== 'Present';
  if (status === 'Present' && !time.value) time.value = '10:00';
}

let attDateLoaded = '';
loaders.attendance = safe(async () => {
  if (!confirmLeave('attendance')) { $('attDate').value = attDateLoaded; return; }
  const date = $('attDate').value;
  const rows = await api(`/api/attendance?date=${date}`);
  if (date !== $('attDate').value) return; // A newer date was picked while loading.
  attDateLoaded = date;
  $('attBody').innerHTML = rows.length ? rows.map((r, i) => `
    <tr data-id="${r.employee_id}" data-search="${searchKey(r)}">
      <td class="muted">${i + 1}</td>
      <td>${personCell(r.name, r.emp_code)}</td>
      <td><div class="seg">${STATUSES.map((s) => `<button type="button" data-v="${s}">${s}</button>`).join('')}</div></td>
      <td><input type="time" class="time" value="${r.in_time || ''}"></td>
    </tr>`).join('') : emptyRow(4);
  rows.forEach((r) => setStatus($('attBody').querySelector(`tr[data-id="${r.employee_id}"]`), r.status || ''));
  setDirty('attendance', false);
  updateAttStats();
});

$('attDate').addEventListener('change', loaders.attendance);

$('attBody').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg button');
  if (!btn) return;
  const tr = btn.closest('tr');
  // Clicking the active status again clears it.
  setStatus(tr, tr.dataset.status === btn.dataset.v ? '' : btn.dataset.v);
  setDirty('attendance', true);
  updateAttStats();
});
$('attBody').addEventListener('input', () => setDirty('attendance', true));

$('attAllPresent').addEventListener('click', () => {
  document.querySelectorAll('#attBody tr[data-id]').forEach((tr) => { if (!tr.hidden) setStatus(tr, 'Present'); });
  setDirty('attendance', true);
  updateAttStats();
});

$('attCopy').addEventListener('click', safe(async () => {
  const rows = await api(`/api/attendance?date=${addDays($('attDate').value, -1)}`);
  const marked = rows.filter((r) => r.status);
  if (!marked.length) throw new Error('The previous day has no attendance to copy.');
  marked.forEach((r) => {
    const tr = $('attBody').querySelector(`tr[data-id="${r.employee_id}"]`);
    if (!tr) return;
    tr.querySelector('.time').value = r.in_time || '';
    setStatus(tr, r.status);
  });
  setDirty('attendance', true);
  updateAttStats();
  toast('Copied. Check it and press Save.');
}));

$('attClear').addEventListener('click', () => {
  document.querySelectorAll('#attBody tr[data-id]').forEach((tr) => setStatus(tr, ''));
  setDirty('attendance', true);
  updateAttStats();
  toast('Cleared. Press Save to remove this day\'s attendance.');
});

$('attSave').addEventListener('click', safe(async () => {
  const records = [...document.querySelectorAll('#attBody tr[data-id]')].map((tr) => ({
    employee_id: Number(tr.dataset.id),
    status: tr.dataset.status,
    in_time: tr.querySelector('.time').value || null,
  }));
  await api('/api/attendance', { method: 'POST', body: { date: $('attDate').value, records } });
  setDirty('attendance', false);
  toast('Attendance saved');
}));

/* ---------- Meals ---------- */
const mealChips = (r) => `<div class="chips">${MEALS.map((m) => `<button type="button" class="chip ${r[m] ? 'on' : ''}" data-meal="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>`;
const chipValues = (tr) => Object.fromEntries(MEALS.map((m) => [m, tr.querySelector(`.chip[data-meal="${m}"]`).classList.contains('on')]));

function updateMealTotals() {
  const sums = { breakfast: 0, lunch: 0, dinner: 0 };
  document.querySelectorAll('#mealBody tr[data-id]').forEach((tr) => {
    const on = tr.querySelectorAll('.chip.on');
    on.forEach((c) => { sums[c.dataset.meal]++; });
    tr.querySelector('.count-badge').textContent = on.length;
  });
  $('sumB').textContent = sums.breakfast;
  $('sumL').textContent = sums.lunch;
  $('sumD').textContent = sums.dinner;
  $('sumT').textContent = sums.breakfast + sums.lunch + sums.dinner;
  $('sumCost').textContent = money(sums.breakfast * settings.breakfast_rate + (sums.lunch + sums.dinner) * settings.meal_rate);
}

let mealDateLoaded = '';
loaders.meals = safe(async () => {
  if (!confirmLeave('meals')) { $('mealDate').value = mealDateLoaded; return; }
  const date = $('mealDate').value;
  const rows = await api(`/api/meals?date=${date}`);
  if (date !== $('mealDate').value) return; // A newer date was picked while loading.
  mealDateLoaded = date;
  $('mealBody').innerHTML = rows.length ? rows.map((r, i) => `
    <tr data-id="${r.employee_id}" data-search="${searchKey(r)}">
      <td class="muted">${i + 1}</td>
      <td>${personCell(r.name, r.emp_code)}</td>
      <td>${mealChips(r)}</td>
      <td class="num"><span class="count-badge"></span></td>
    </tr>`).join('') : emptyRow(4);
  setDirty('meals', false);
  updateMealTotals();
});

$('mealDate').addEventListener('change', loaders.meals);

$('mealBody').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  chip.classList.toggle('on');
  setDirty('meals', true);
  updateMealTotals();
});

// "All Breakfast" etc: turns the meal on for every visible row, or off if all are already on.
document.querySelectorAll('[data-all]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const chips = [...document.querySelectorAll(`#mealBody tr:not([hidden]) .chip[data-meal="${btn.dataset.all}"]`)];
    const turnOn = chips.some((c) => !c.classList.contains('on'));
    chips.forEach((c) => c.classList.toggle('on', turnOn));
    setDirty('meals', true);
    updateMealTotals();
  });
});

$('mealCopy').addEventListener('click', safe(async () => {
  const rows = await api(`/api/meals?date=${addDays($('mealDate').value, -1)}`);
  if (!rows.some((r) => MEALS.some((m) => r[m]))) throw new Error('The previous day has no meals to copy.');
  rows.forEach((r) => {
    $('mealBody').querySelectorAll(`tr[data-id="${r.employee_id}"] .chip`).forEach((c) => c.classList.toggle('on', r[c.dataset.meal]));
  });
  setDirty('meals', true);
  updateMealTotals();
  toast('Copied. Check it and press Save.');
}));

$('mealClear').addEventListener('click', () => {
  document.querySelectorAll('#mealBody .chip.on').forEach((c) => c.classList.remove('on'));
  setDirty('meals', true);
  updateMealTotals();
  toast('Cleared. Press Save to remove this day\'s meals.');
});

$('mealSave').addEventListener('click', safe(async () => {
  const records = [...document.querySelectorAll('#mealBody tr[data-id]')].map((tr) => ({ employee_id: Number(tr.dataset.id), ...chipValues(tr) }));
  await api('/api/meals', { method: 'POST', body: { date: $('mealDate').value, records } });
  setDirty('meals', false);
  toast('Food list saved');
}));

/* ---------- Monthly sheet ---------- */
let sheetLoaded = { employee: '', month: '' };
const sheetRows = () => [...document.querySelectorAll('#shBody tr[data-date]')];

function updateSheetTotals() {
  const count = (sel) => document.querySelectorAll(`#shBody ${sel}`).length;
  const breakfast = count('.chip.on[data-meal="breakfast"]');
  const mains = count('.chip.on') - breakfast;
  $('shPresent').textContent = sheetRows().filter((tr) => tr.querySelector('.status').value === 'Present').length;
  $('shB').textContent = breakfast;
  $('shLD').textContent = mains;
  $('shCost').textContent = money(breakfast * settings.breakfast_rate + mains * settings.meal_rate);
}

function setSheetStatus(tr, status) {
  const select = tr.querySelector('.status');
  const time = tr.querySelector('.time');
  select.value = status;
  select.dataset.v = status;
  time.disabled = status !== 'Present';
  if (status === 'Present' && !time.value) time.value = '10:00';
}

function sheetChanged(tr) {
  tr.dataset.changed = '1';
  setDirty('sheet', true);
  updateSheetTotals();
}

loaders.sheet = safe(async () => {
  if (!confirmLeave('sheet')) {
    $('shEmployee').value = sheetLoaded.employee;
    $('shMonth').value = sheetLoaded.month;
    return;
  }
  const employees = (await api('/api/employees')).filter((e) => e.active);
  const picked = $('shEmployee').value;
  $('shEmployee').innerHTML = employees.map((e) => `<option value="${e.id}">${esc(e.name)}</option>`).join('');
  if (employees.some((e) => String(e.id) === picked)) $('shEmployee').value = picked;
  const employee = $('shEmployee').value;
  const month = $('shMonth').value;
  if (!employee) { $('shBody').innerHTML = emptyRow(4); return; }

  const { from, to } = monthRange(month);
  const data = await api(`/api/records?from=${from}&to=${to}`);
  if (employee !== $('shEmployee').value || month !== $('shMonth').value) return;
  sheetLoaded = { employee, month };
  const byDate = (list) => new Map(list.filter((r) => String(r.employee_id) === employee).map((r) => [r.date, r]));
  const att = byDate(data.attendance);
  const meals = byDate(data.meals);

  let html = '';
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const a = att.get(date) || {};
    const m = meals.get(date) || {};
    const classes = [new Date(`${date}T00:00:00`).getDay() === 0 ? 'sunday' : '', date === today() ? 'today' : ''].join(' ');
    html += `<tr data-date="${date}" class="${classes}">
      <td class="day">${fmtDate(date)}</td>
      <td><select class="status" aria-label="Status"><option value="">--</option>${STATUSES.map((s) => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
      <td><input type="time" class="time" aria-label="In-time" value="${a.in_time || ''}"></td>
      <td>${mealChips(m)}</td>
    </tr>`;
  }
  $('shBody').innerHTML = html;
  sheetRows().forEach((tr) => setSheetStatus(tr, tr.querySelector('.status').value));
  $('shHint').textContent = `${att.size} days marked, ${meals.size} days with meals`;
  setDirty('sheet', false);
  updateSheetTotals();
});

$('shEmployee').addEventListener('change', loaders.sheet);
$('shMonth').addEventListener('change', loaders.sheet);
$('shBody').addEventListener('change', (e) => {
  const tr = e.target.closest('tr');
  if (e.target.classList.contains('status')) setSheetStatus(tr, e.target.value);
  sheetChanged(tr);
});
$('shBody').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  chip.classList.toggle('on');
  sheetChanged(chip.closest('tr'));
});

$('shFill').addEventListener('click', () => {
  const blank = sheetRows().filter((tr) => tr.dataset.date <= today() && !tr.querySelector('.status').value);
  blank.forEach((tr) => {
    setSheetStatus(tr, tr.classList.contains('sunday') ? 'Week Off' : 'Present');
    sheetChanged(tr);
  });
  toast(blank.length ? `${blank.length} days filled. Check them and press Save.` : 'No blank days to fill.');
});

$('sheetSave').addEventListener('click', safe(async () => {
  const days = sheetRows().filter((tr) => tr.dataset.changed).map((tr) => ({
    date: tr.dataset.date,
    status: tr.querySelector('.status').value,
    in_time: tr.querySelector('.time').value || null,
    ...chipValues(tr),
  }));
  if (!days.length) { toast('Nothing to save'); return; }
  await api('/api/sheet', { method: 'POST', body: { employee_id: Number(sheetLoaded.employee), days } });
  setDirty('sheet', false);
  toast(`${days.length} days saved`);
  loaders.sheet();
}));

/* ---------- Bill ---------- */
function setMonthRange() {
  const { from, to } = monthRange($('billMonth').value);
  $('billFrom').value = from;
  $('billTo').value = to;
}

const rangeQuery = () => `from=${$('billFrom').value}&to=${$('billTo').value}`;

loaders.bill = safe(async () => {
  const bill = await api(`/api/bill?${rangeQuery()}`);
  $('bHead').textContent = `Breakfast (Rs ${bill.breakfast_rate})`;
  $('mHead').textContent = `Lunch / Dinner (Rs ${bill.meal_rate})`;
  $('billBody').innerHTML = bill.items.length ? bill.items.map((i, idx) => `
    <tr>
      <td class="muted">${idx + 1}</td>
      <td>${personCell(i.name, i.emp_code)}</td>
      <td class="num"><span class="count-badge">${i.total_meals}</span></td>
      <td>${i.breakfast} x ${bill.breakfast_rate} = <b>${money(i.breakfast_amount)}</b></td>
      <td>${i.lunch_dinner} x ${bill.meal_rate} = <b>${money(i.meal_amount)}</b></td>
      <td class="num"><b>${money(i.total_amount)}</b></td>
    </tr>`).join('') + `
    <tr class="grand"><td></td><td>GRAND TOTAL</td><td class="num">${bill.grand_total_meals}</td><td></td><td></td><td class="num">${money(bill.grand_total_amount)}</td></tr>`
    : emptyRow(6, 'No meals in this period.');
  $('printMess').textContent = bill.mess_name;
  $('printPeriod').textContent = `${fmtDate(bill.from)} to ${fmtDate(bill.to)}`;
  $('billPeople').textContent = bill.items.length;
  $('billBreakfast').textContent = bill.items.reduce((s, i) => s + i.breakfast, 0);
  $('billLD').textContent = bill.items.reduce((s, i) => s + i.lunch_dinner, 0);
  $('billMeals').textContent = bill.grand_total_meals;
  $('billAmount').textContent = money(bill.grand_total_amount);
});

$('billMonth').addEventListener('change', () => { setMonthRange(); loaders.bill(); });
$('billShow').addEventListener('click', loaders.bill);
$('billPrint').addEventListener('click', () => window.print());
document.querySelectorAll('[data-export]').forEach((btn) => {
  btn.addEventListener('click', () => { window.location = `/api/export/${btn.dataset.export}?${rangeQuery()}`; });
});

/* ---------- Records ---------- */
let records = { attendance: [], meals: [] };
let recType = 'attendance';
const mealPills = (r) => MEALS.filter((m) => r[m]).map((m) => `<span class="pill ${m}">${m[0].toUpperCase() + m.slice(1)}</span>`).join('');

function renderRecSummary() {
  const people = new Map();
  const get = (r) => {
    if (!people.has(r.employee_id)) people.set(r.employee_id, { name: r.name, code: r.emp_code, meals: 0 });
    return people.get(r.employee_id);
  };
  records.attendance.forEach((r) => { const p = get(r); p[r.status] = (p[r.status] || 0) + 1; });
  records.meals.forEach((r) => { get(r).meals += MEALS.filter((m) => r[m]).length; });
  const list = [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
  $('recSummary').innerHTML = list.length ? list.map((p) => `
    <tr>
      <td>${personCell(p.name, p.code)}</td>
      ${STATUSES.map((s) => `<td class="num">${p[s] || 0}</td>`).join('')}
      <td class="num"><span class="count-badge">${p.meals}</span></td>
    </tr>`).join('') : emptyRow(7, 'No entries in this month.');
}

function renderRecList() {
  const isAtt = recType === 'attendance';
  $('recHead').innerHTML = `<tr><th>Date</th><th>Employee</th><th>${isAtt ? 'Status' : 'Meals'}</th>${isAtt ? '<th>In-Time</th>' : ''}<th></th></tr>`;
  const rows = records[recType];
  $('recBody').innerHTML = rows.length ? rows.map((r) => `
    <tr data-search="${searchKey(r)}" data-emp="${r.employee_id}" data-date="${r.date}">
      <td>${fmtDate(r.date)}</td>
      <td>${personCell(r.name, r.emp_code)}</td>
      <td>${isAtt ? `<span class="pill ${esc(r.status.replace(' ', ''))}">${esc(r.status)}</span>` : mealPills(r)}</td>
      ${isAtt ? `<td>${r.in_time || '<span class="muted">-</span>'}</td>` : ''}
      <td class="row-actions"><button class="btn ghost small edit">Edit</button> <button class="btn danger small delete">Delete</button></td>
    </tr>`).join('') : emptyRow(isAtt ? 5 : 4, 'No entries in this month.');
  document.querySelector('.search[data-body="recBody"]').dispatchEvent(new Event('input'));
}

loaders.records = safe(async () => {
  const { from, to } = monthRange($('recMonth').value);
  records = await api(`/api/records?from=${from}&to=${to}`);
  renderRecSummary();
  renderRecList();
});

$('recMonth').addEventListener('change', loaders.records);
document.querySelectorAll('[data-rec]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-rec]').forEach((b) => b.classList.toggle('on', b === btn));
    recType = btn.dataset.rec;
    renderRecList();
  });
});

$('recBody').addEventListener('click', safe(async (e) => {
  const tr = e.target.closest('tr[data-emp]');
  if (!tr) return;
  if (e.target.classList.contains('edit')) {
    openDay(recType, tr.dataset.date);
  } else if (e.target.classList.contains('delete')) {
    if (!confirm(`Delete this ${recType === 'attendance' ? 'attendance' : 'food'} entry?`)) return;
    await api(`/api/records/${recType}/${tr.dataset.emp}/${tr.dataset.date}`, { method: 'DELETE' });
    toast('Entry deleted');
    loaders.records();
  }
}));

/* ---------- Documents ---------- */
const DOC_CATEGORIES = ['Bill', 'ID Proof', 'Letter', 'Receipt', 'Report', 'Other'];
const MAX_DOC_MB = 4;
const fileSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const PREVIEWABLE = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
let employeesCache = [];

const employeeOptions = (selected) => `<option value="">-- None --</option>${employeesCache
  .map((e) => `<option value="${e.id}" ${e.id === selected ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}`;
const categoryOptions = (selected) => DOC_CATEGORIES
  .map((c) => `<option ${c === selected ? 'selected' : ''}>${c}</option>`).join('');

loaders.documents = safe(async () => {
  const [docs, emps] = await Promise.all([api('/api/documents'), api('/api/employees')]);
  employeesCache = emps;
  $('docEmployee').innerHTML = employeeOptions(null);
  $('docCount').textContent = `${docs.length} document${docs.length === 1 ? '' : 's'}`;
  $('docBody').innerHTML = docs.length ? docs.map((d) => `
    <tr data-id="${d.id}" data-search="${esc(`${d.title} ${d.category} ${d.employee_name || ''} ${d.file_name}`.toLowerCase())}">
      <td><input class="cell title" value="${esc(d.title)}"></td>
      <td><select class="cell category">${categoryOptions(d.category)}</select></td>
      <td><select class="cell employee">${employeeOptions(d.employee_id)}</select></td>
      <td><div class="file-name" title="${esc(d.file_name)}">${esc(d.file_name)}</div><div class="file-size">${fileSize(d.size_bytes)}</div></td>
      <td class="muted">${new Date(d.created_at).toLocaleDateString('en-IN')}</td>
      <td class="row-actions">
        ${PREVIEWABLE.includes(d.mime_type) ? `<a class="btn ghost small" href="/api/documents/${d.id}/file?view=1" target="_blank" rel="noopener">View</a>` : ''}
        <a class="btn outline small" href="/api/documents/${d.id}/file">&#8595;</a>
        <button class="btn ghost small save">Update</button>
        <button class="btn danger small delete">Delete</button>
      </td>
    </tr>`).join('') : emptyRow(6, 'No documents yet. Upload the first one above.');
});

$('docForm').addEventListener('submit', safe(async (e) => {
  e.preventDefault();
  const file = $('docFile').files[0];
  if (!file) return;
  if (file.size > MAX_DOC_MB * 1048576) throw new Error(`File is too large. Maximum size is ${MAX_DOC_MB} MB.`);
  const params = new URLSearchParams({
    title: $('docTitle').value, category: $('docCategory').value,
    employee_id: $('docEmployee').value, file_name: file.name,
  });
  const btn = $('docUpload');
  btn.disabled = true;
  btn.textContent = 'Uploading...';
  try {
    const res = await fetch(`/api/documents?${params}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Upload failed');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '&#8593; Upload';
  }
  e.target.reset();
  toast('Document uploaded');
  loaders.documents();
}));

$('docBody').addEventListener('click', safe(async (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  if (e.target.classList.contains('save')) {
    await api(`/api/documents/${tr.dataset.id}`, {
      method: 'PATCH',
      body: { title: tr.querySelector('.title').value, category: tr.querySelector('.category').value, employee_id: tr.querySelector('.employee').value },
    });
    toast('Document updated');
    loaders.documents();
  } else if (e.target.classList.contains('delete')) {
    if (!confirm('Delete this document permanently?')) return;
    await api(`/api/documents/${tr.dataset.id}`, { method: 'DELETE' });
    toast('Document deleted');
    loaders.documents();
  }
}));

/* ---------- Employees ---------- */
loaders.employees = safe(async () => {
  const rows = await api('/api/employees');
  $('empCount').textContent = `${rows.filter((e) => e.active).length} active of ${rows.length}`;
  $('empBody').innerHTML = rows.length ? rows.map((e, i) => `
    <tr data-id="${e.id}" data-search="${searchKey(e)}" class="${e.active ? '' : 'inactive'}">
      <td class="muted">${i + 1}</td>
      <td><input class="cell name" value="${esc(e.name)}"></td>
      <td><input class="cell code" value="${esc(e.emp_code)}"></td>
      <td class="muted">${esc(e.company)}</td>
      <td><input type="checkbox" class="active" ${e.active ? 'checked' : ''}></td>
      <td class="num"><button class="btn ghost small save">Update</button> <button class="btn danger small delete">Delete</button></td>
    </tr>`).join('') : emptyRow(6, 'No employees yet. Add the first one above.');
});

$('empForm').addEventListener('submit', safe(async (e) => {
  e.preventDefault();
  await api('/api/employees', { method: 'POST', body: { name: $('empName').value, emp_code: $('empCode').value, company: $('empCompany').value } });
  e.target.reset();
  toast('Employee added');
  loaders.employees();
}));

$('empBody').addEventListener('click', safe(async (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  const id = tr.dataset.id;
  if (e.target.classList.contains('save')) {
    await api(`/api/employees/${id}`, {
      method: 'PATCH',
      body: { name: tr.querySelector('.name').value, emp_code: tr.querySelector('.code').value, active: tr.querySelector('.active').checked },
    });
    toast('Employee updated');
    loaders.employees();
  } else if (e.target.classList.contains('delete')) {
    if (!confirm('Delete this employee and all their attendance and food records?')) return;
    await api(`/api/employees/${id}`, { method: 'DELETE' });
    toast('Employee deleted');
    loaders.employees();
  }
}));

/* ---------- Settings ---------- */
async function loadSettings() {
  const s = await api('/api/settings');
  settings = { ...s, breakfast_rate: Number(s.breakfast_rate) || 0, meal_rate: Number(s.meal_rate) || 0 };
  return settings;
}

loaders.settings = safe(async () => {
  const s = await loadSettings();
  $('setMess').value = s.mess_name || '';
  $('setB').value = s.breakfast_rate;
  $('setM').value = s.meal_rate;
});

$('setForm').addEventListener('submit', safe(async (e) => {
  e.preventDefault();
  await api('/api/settings', { method: 'PUT', body: { mess_name: $('setMess').value, breakfast_rate: $('setB').value, meal_rate: $('setM').value } });
  await loadSettings();
  toast('Settings saved');
}));

/* ---------- Init ---------- */
$('todayLabel').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
$('attDate').value = $('mealDate').value = today();
$('billMonth').value = $('recMonth').value = $('shMonth').value = today().slice(0, 7);
setMonthRange();
const startTab = location.hash.slice(1);
// Rates are needed for cost figures, so load them before the first tab.
safe(loadSettings)().then(() => openTab(loaders[startTab] ? startTab : 'home'));
