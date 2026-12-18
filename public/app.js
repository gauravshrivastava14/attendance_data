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
const dirty = { attendance: false, meals: false };
function setDirty(tab, value) {
  dirty[tab] = value;
  const btn = $(tab === 'attendance' ? 'attSave' : 'mealSave');
  btn.classList.toggle('dirty', value);
  btn.textContent = `${value ? 'Save changes' : 'Save'} ${tab === 'attendance' ? 'Attendance' : 'Food List'}`;
}
const confirmLeave = (tab) => !dirty[tab] || confirm('You have unsaved changes. Discard them?');
window.addEventListener('beforeunload', (e) => { if (dirty.attendance || dirty.meals) e.preventDefault(); });

/* ---------- Tabs ---------- */
const loaders = {};
document.querySelectorAll('nav button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('nav button, .tab').forEach((el) => el.classList.remove('active'));
    btn.classList.add('active');
    $(btn.dataset.tab).classList.add('active');
    loaders[btn.dataset.tab]?.();
  });
});

/* ---------- Shared: date arrows and search ---------- */
document.querySelectorAll('[data-shift]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = $(btn.dataset.target);
    const d = new Date(`${input.value}T00:00:00`);
    d.setDate(d.getDate() + Number(btn.dataset.shift));
    input.value = localIso(d);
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
  const rows = await api(`/api/attendance?date=${$('attDate').value}`);
  attDateLoaded = $('attDate').value;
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
  const rows = await api(`/api/meals?date=${$('mealDate').value}`);
  mealDateLoaded = $('mealDate').value;
  $('mealBody').innerHTML = rows.length ? rows.map((r, i) => `
    <tr data-id="${r.employee_id}" data-search="${searchKey(r)}">
      <td class="muted">${i + 1}</td>
      <td>${personCell(r.name, r.emp_code)}</td>
      <td><div class="chips">${MEALS.map((m) => `<button type="button" class="chip ${r[m] ? 'on' : ''}" data-meal="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div></td>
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

$('mealSave').addEventListener('click', safe(async () => {
  const records = [...document.querySelectorAll('#mealBody tr[data-id]')].map((tr) => {
    const rec = { employee_id: Number(tr.dataset.id) };
    MEALS.forEach((m) => { rec[m] = tr.querySelector(`.chip[data-meal="${m}"]`).classList.contains('on'); });
    return rec;
  });
  await api('/api/meals', { method: 'POST', body: { date: $('mealDate').value, records } });
  setDirty('meals', false);
  toast('Food list saved');
}));

/* ---------- Bill ---------- */
function setMonthRange() {
  const [y, m] = $('billMonth').value.split('-').map(Number);
  $('billFrom').value = localIso(new Date(y, m - 1, 1));
  $('billTo').value = localIso(new Date(y, m, 0));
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
    </tr>`).join('') : emptyRow(6, 'No meals in this period.');
  $('billPeople').textContent = bill.items.length;
  $('billBreakfast').textContent = bill.items.reduce((s, i) => s + i.breakfast, 0);
  $('billLD').textContent = bill.items.reduce((s, i) => s + i.lunch_dinner, 0);
  $('billMeals').textContent = bill.grand_total_meals;
  $('billAmount').textContent = money(bill.grand_total_amount);
});

$('billMonth').addEventListener('change', () => { setMonthRange(); loaders.bill(); });
$('billShow').addEventListener('click', loaders.bill);
document.querySelectorAll('[data-export]').forEach((btn) => {
  btn.addEventListener('click', () => { window.location = `/api/export/${btn.dataset.export}?${rangeQuery()}`; });
});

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
$('billMonth').value = today().slice(0, 7);
setMonthRange();
safe(loadSettings)();
loaders.attendance();
