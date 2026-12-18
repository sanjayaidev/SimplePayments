const $ = (s) => document.querySelector(s);
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDate = (s) => new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const fmtMonth = (s) => new Date(s + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const STATUSES = ['Pending', 'Partial', 'Paid', 'Cancelled'];
const TASK_STATUSES = ['To do', 'In progress', 'Done'];

async function api(url, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

let clients = [];
let received = [];
let pendings = [];
let tasks = [];
let currentTab = 'dashboard';

// ---------- tabs ----------
document.querySelectorAll('#tabs button').forEach((b) =>
  b.addEventListener('click', () => showTab(b.dataset.tab))
);
function showTab(tab) {
  currentTab = tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['dashboard', 'received', 'pending', 'tasks'].forEach((t) => ($('#tab-' + t).hidden = t !== tab));
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'received') loadReceived();
  if (tab === 'pending') loadPending();
  if (tab === 'tasks') loadTasks();
}
const refresh = () => showTab(currentTab);

// ---------- dashboard ----------
function setRange(kind) {
  const today = new Date();
  let from = '', to = ymd(today);
  if (kind === 'month') from = ymd(new Date(today.getFullYear(), today.getMonth(), 1));
  if (kind === '30') from = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30));
  if (kind === 'fy') {
    const y = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1; // Apr–Mar
    from = `${y}-04-01`;
  }
  if (kind === 'all') to = '';
  $('#d-from').value = from;
  $('#d-to').value = to;
  loadDashboard();
}
document.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => setRange(b.dataset.range)));
$('#d-from').addEventListener('change', loadDashboard);
$('#d-to').addEventListener('change', loadDashboard);

function bars(rows, labelKey, labelFmt = (x) => x) {
  if (!rows.length) return '<div class="empty">No income in this range.</div>';
  const max = Math.max(...rows.map((r) => r.amount));
  return rows
    .map(
      (r) => `<div class="bar-row">
        <span class="label" title="${esc(labelFmt(r[labelKey]))}">${esc(labelFmt(r[labelKey]))}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(r.amount / max) * 100}%"></div></div>
        <span class="val">${inr(r.amount)}</span></div>`
    )
    .join('');
}

async function loadDashboard() {
  const q = new URLSearchParams();
  if ($('#d-from').value) q.set('from', $('#d-from').value);
  if ($('#d-to').value) q.set('to', $('#d-to').value);
  const d = await api('/api/dashboard?' + q);
  $('#c-total').textContent = inr(d.total);
  $('#c-count').textContent = `${d.count} payment${d.count === 1 ? '' : 's'}`;
  $('#c-pending').textContent = inr(d.pending.amount);
  $('#c-pending-count').textContent = `${d.pending.count} open entr${d.pending.count === 1 ? 'y' : 'ies'}`;
  $('#c-overdue').textContent = inr(d.pending.overdueAmount);
  $('#c-overdue-count').textContent = `${d.pending.overdueCount} past due date`;
  $('#monthly').innerHTML = bars(d.monthly, 'month', fmtMonth);
  $('#per-client').innerHTML = bars(d.perClient, 'client');
}

// ---------- received ----------
async function loadReceived() {
  received = await api('/api/payments');
  const rows = received
    .map(
      (p) => `<tr>
        <td>${fmtDate(p.date)}</td><td>${esc(p.client)}</td><td>${esc(p.service)}</td>
        <td class="num">${inr(p.amount)}</td><td class="notes">${esc(p.notes)}</td>
        <td class="num"><button class="link" data-edit="${p.id}">Edit</button><button class="link danger" data-del="${p.id}">Delete</button></td></tr>`
    )
    .join('');
  $('#received-table').innerHTML =
    `<thead><tr><th>Date</th><th>Client</th><th>Service</th><th class="num">Amount</th><th>Notes</th><th></th></tr></thead>
     <tbody>${rows || '<tr><td colspan="6" class="empty">No payments yet. Add your first one.</td></tr>'}</tbody>`;
}
$('#received-table').addEventListener('click', async (e) => {
  const edit = e.target.dataset.edit, del = e.target.dataset.del;
  if (edit) openForm('received', received.find((p) => p.id == edit));
  if (del && confirm('Delete this payment?')) {
    await api('/api/payments/' + del, 'DELETE');
    refresh();
  }
});
$('#add-received').addEventListener('click', () => openForm('received'));

// ---------- pending ----------
async function loadPending() {
  pendings = await api('/api/pendings');
  const f = $('#pending-filter').value;
  const list = pendings.filter((p) =>
    f === 'all' ? true : f === 'open' ? ['Pending', 'Partial'].includes(p.status) : p.status === f
  );
  const today = ymd(new Date());
  const rows = list
    .map((p) => {
      const overdue = ['Pending', 'Partial'].includes(p.status) && p.dueDate < today;
      return `<tr class="${overdue ? 'overdue' : ''}">
        <td>${esc(p.client)}</td>
        <td class="due">${fmtDate(p.dueDate)}${overdue ? ' <span class="badge">overdue</span>' : ''}</td>
        <td>${esc(p.service)}</td><td class="num">${inr(p.amount)}</td>
        <td><select data-status="${p.id}">${STATUSES.map((s) => `<option${s === p.status ? ' selected' : ''}>${s}</option>`).join('')}</select></td>
        <td class="notes">${esc(p.notes)}</td>
        <td class="num"><button class="link" data-edit="${p.id}">Edit</button><button class="link danger" data-del="${p.id}">Delete</button></td></tr>`;
    })
    .join('');
  $('#pending-table').innerHTML =
    `<thead><tr><th>Client</th><th>Due date</th><th>Service</th><th class="num">Amount</th><th>Status</th><th>Notes</th><th></th></tr></thead>
     <tbody>${rows || '<tr><td colspan="7" class="empty">Nothing here.</td></tr>'}</tbody>`;
}
$('#pending-filter').addEventListener('change', loadPending);
$('#pending-table').addEventListener('click', async (e) => {
  const edit = e.target.dataset.edit, del = e.target.dataset.del;
  if (edit) openForm('pending', pendings.find((p) => p.id == edit));
  if (del && confirm('Delete this pending entry?')) {
    await api('/api/pendings/' + del, 'DELETE');
    refresh();
  }
});
$('#pending-table').addEventListener('change', async (e) => {
  const id = e.target.dataset.status;
  if (!id) return;
  try {
    await api(`/api/pendings/${id}/status`, 'PATCH', { status: e.target.value });
    loadPending();
  } catch (err) {
    alert(err.message);
    loadPending();
  }
});
$('#add-pending').addEventListener('click', () => openForm('pending'));

// ---------- tasks ----------
async function loadTasks() {
  tasks = await api('/api/tasks');
  const f = $('#task-filter').value;
  const list = tasks.filter((t) =>
    f === 'all' ? true : f === 'open' ? t.status !== 'Done' : t.status === f
  );
  const today = ymd(new Date());
  const rows = list
    .map((t) => {
      const overdue = t.status !== 'Done' && t.dueDate < today;
      return `<tr class="${overdue ? 'overdue' : ''}">
        <td>${esc(t.client)}</td>
        <td>${esc(t.name)}</td>
        <td class="due">${fmtDate(t.dueDate)}${overdue ? ' <span class="badge">overdue</span>' : ''}</td>
        <td><select data-task-status="${t.id}">${TASK_STATUSES.map((s) => `<option${s === t.status ? ' selected' : ''}>${s}</option>`).join('')}</select></td>
        <td class="notes">${esc(t.details)}</td>
        <td class="notes">${esc(t.notes)}</td>
        <td class="num"><button class="link" data-edit="${t.id}">Edit</button><button class="link danger" data-del="${t.id}">Delete</button></td></tr>`;
    })
    .join('');
  $('#task-table').innerHTML =
    `<thead><tr><th>Client</th><th>Task</th><th>Due date</th><th>Status</th><th>Details</th><th>Notes</th><th></th></tr></thead>
     <tbody>${rows || '<tr><td colspan="7" class="empty">No tasks here.</td></tr>'}</tbody>`;
}
$('#task-filter').addEventListener('change', loadTasks);
$('#task-table').addEventListener('click', async (e) => {
  const edit = e.target.dataset.edit, del = e.target.dataset.del;
  if (edit) openForm('task', tasks.find((t) => t.id == edit));
  if (del && confirm('Delete this task?')) {
    await api('/api/tasks/' + del, 'DELETE');
    refresh();
  }
});
$('#task-table').addEventListener('change', async (e) => {
  const id = e.target.dataset.taskStatus;
  if (!id) return;
  try {
    await api(`/api/tasks/${id}/status`, 'PATCH', { status: e.target.value });
  } catch (err) {
    alert(err.message);
  }
  loadTasks();
});
$('#add-task').addEventListener('click', () => openForm('task'));

// ---------- add / edit form (payments, pending entries, tasks) ----------
const dlg = $('#dlg');
let formKind = null, editingId = null;

async function loadClients() {
  clients = await api('/api/clients');
}
function fillClientSelect(selected) {
  const opts = clients.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`);
  opts.push('<option value="__new__">+ Add new client…</option>');
  $('#f-client-select').innerHTML = opts.join('');
  const useNew = !clients.length || (selected && !clients.includes(selected));
  $('#f-client-select').value = useNew ? '__new__' : selected || clients[0];
  $('#f-client-new').value = useNew && selected ? selected : '';
  toggleNewClient();
}
function toggleNewClient() {
  const isNew = $('#f-client-select').value === '__new__';
  $('#f-client-new').hidden = !isNew;
  $('#f-client-new').required = isNew;
  if (isNew) $('#f-client-new').focus();
}
$('#f-client-select').addEventListener('change', toggleNewClient);

async function openForm(kind, entry) {
  formKind = kind;
  editingId = entry ? entry.id : null;
  await loadClients();
  const isPending = kind === 'pending';
  const isTask = kind === 'task';
  const hasStatus = isPending || isTask;
  const label = { received: 'payment received', pending: 'pending payment', task: 'task' }[kind];
  $('#dlg-title').textContent = `${entry ? 'Edit' : 'Add'} ${label}`;
  $('#f-date-label').textContent = hasStatus ? 'Due date' : 'Date';
  $('#f-service-label').textContent = isTask ? 'Task name' : 'For which service';
  $('#f-amount-wrap').hidden = isTask;
  $('#f-amount').required = !isTask; // a hidden required field would silently block saving
  $('#f-details-wrap').hidden = !isTask;
  $('#f-status-wrap').hidden = !hasStatus;
  const statuses = isTask ? TASK_STATUSES : STATUSES;
  $('#f-status').innerHTML = statuses.map((s) => `<option>${s}</option>`).join('');
  fillClientSelect(entry && entry.client);
  $('#f-date').value = entry ? (hasStatus ? entry.dueDate : entry.date) : ymd(new Date());
  $('#f-amount').value = entry && !isTask ? entry.amount : '';
  $('#f-service').value = entry ? (isTask ? entry.name : entry.service) : '';
  $('#f-details').value = entry && isTask ? entry.details : '';
  $('#f-status').value = entry ? entry.status : statuses[0];
  $('#f-notes').value = entry ? entry.notes : '';
  $('#f-error').hidden = true;
  dlg.showModal();
}
$('#f-cancel').addEventListener('click', () => dlg.close());

$('#form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const isPending = formKind === 'pending';
  const isTask = formKind === 'task';
  const sel = $('#f-client-select').value;
  const body = {
    client: sel === '__new__' ? $('#f-client-new').value : sel,
    notes: $('#f-notes').value,
  };
  if (isTask) {
    body.name = $('#f-service').value;
    body.details = $('#f-details').value;
    body.dueDate = $('#f-date').value;
    body.status = $('#f-status').value;
  } else {
    body.amount = $('#f-amount').value;
    body.service = $('#f-service').value;
    body[isPending ? 'dueDate' : 'date'] = $('#f-date').value;
    if (isPending) body.status = $('#f-status').value;
  }

  const base = { received: '/api/payments', pending: '/api/pendings', task: '/api/tasks' }[formKind];
  try {
    await api(editingId ? `${base}/${editingId}` : base, editingId ? 'PUT' : 'POST', body);
    dlg.close();
    refresh();
  } catch (err) {
    $('#f-error').textContent = err.message;
    $('#f-error').hidden = false;
  }
});

// ---------- start ----------
setRange('month');
