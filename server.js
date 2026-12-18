const express = require('express');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

// Reuse one client across serverless invocations
const globalForPrisma = globalThis;
const prisma = globalForPrisma.__prisma || new PrismaClient();
if (process.env.NODE_ENV !== 'production') globalForPrisma.__prisma = prisma;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const STATUSES = ['Pending', 'Partial', 'Paid', 'Cancelled'];
const TASK_STATUSES = ['To do', 'In progress', 'Done'];

// ---------- helpers ----------
const toDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  return isNaN(d) ? null : d;
};
const ymd = (d) => d.toISOString().slice(0, 10);

async function resolveClient(name) {
  const clean = (name || '').trim();
  if (!clean) throw new Error('Client name is required');
  const existing = await prisma.client.findFirst({
    where: { name: { equals: clean, mode: 'insensitive' } },
  });
  return existing || prisma.client.create({ data: { name: clean } });
}

// Validate the shared fields; returns { data } or throws
function parseEntry(body, dateField) {
  const date = toDate(body[dateField]);
  if (!date) throw new Error('A valid date is required');
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be greater than 0');
  const service = (body.service || '').trim();
  if (!service) throw new Error('Service is required');
  const notes = (body.notes || '').trim() || null;
  return { [dateField]: date, amount, service, notes };
}

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    console.error(err);
    const status = err.code === 'P2025' ? 404 : 400;
    res.status(status).json({ error: err.code === 'P2025' ? 'Entry not found' : err.message });
  });

const serializePayment = (p) => ({
  id: p.id,
  client: p.client.name,
  date: ymd(p.date),
  amount: p.amount,
  service: p.service,
  notes: p.notes || '',
});
const serializePending = (p) => ({
  id: p.id,
  client: p.client.name,
  dueDate: ymd(p.dueDate),
  amount: p.amount,
  service: p.service,
  notes: p.notes || '',
  status: p.status,
});

// ---------- clients ----------
app.get('/api/clients', wrap(async (req, res) => {
  const clients = await prisma.client.findMany({ orderBy: { name: 'asc' } });
  res.json(clients.map((c) => c.name));
}));

// ---------- payments received ----------
app.get('/api/payments', wrap(async (req, res) => {
  const { from, to } = req.query;
  const where = {};
  if (from || to) {
    where.date = {};
    if (from && toDate(from)) where.date.gte = toDate(from);
    if (to && toDate(to)) where.date.lte = toDate(to);
  }
  const rows = await prisma.payment.findMany({
    where,
    include: { client: true },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
  });
  res.json(rows.map(serializePayment));
}));

app.post('/api/payments', wrap(async (req, res) => {
  const data = parseEntry(req.body, 'date');
  const client = await resolveClient(req.body.client);
  const row = await prisma.payment.create({
    data: { ...data, clientId: client.id },
    include: { client: true },
  });
  res.status(201).json(serializePayment(row));
}));

app.put('/api/payments/:id', wrap(async (req, res) => {
  const data = parseEntry(req.body, 'date');
  const client = await resolveClient(req.body.client);
  const row = await prisma.payment.update({
    where: { id: Number(req.params.id) },
    data: { ...data, clientId: client.id },
    include: { client: true },
  });
  res.json(serializePayment(row));
}));

app.delete('/api/payments/:id', wrap(async (req, res) => {
  await prisma.payment.delete({ where: { id: Number(req.params.id) } });
  res.json({ ok: true });
}));

// ---------- pending payments ----------
app.get('/api/pendings', wrap(async (req, res) => {
  const { status } = req.query;
  const where = status && STATUSES.includes(status) ? { status } : {};
  const rows = await prisma.pending.findMany({
    where,
    include: { client: true },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
  });
  res.json(rows.map(serializePending));
}));

app.post('/api/pendings', wrap(async (req, res) => {
  const data = parseEntry(req.body, 'dueDate');
  const status = STATUSES.includes(req.body.status) ? req.body.status : 'Pending';
  const client = await resolveClient(req.body.client);
  const row = await prisma.pending.create({
    data: { ...data, status, clientId: client.id },
    include: { client: true },
  });
  res.status(201).json(serializePending(row));
}));

app.put('/api/pendings/:id', wrap(async (req, res) => {
  const data = parseEntry(req.body, 'dueDate');
  if (!STATUSES.includes(req.body.status)) throw new Error('Invalid status');
  const client = await resolveClient(req.body.client);
  const row = await prisma.pending.update({
    where: { id: Number(req.params.id) },
    data: { ...data, status: req.body.status, clientId: client.id },
    include: { client: true },
  });
  res.json(serializePending(row));
}));

// Quick status change only
app.patch('/api/pendings/:id/status', wrap(async (req, res) => {
  if (!STATUSES.includes(req.body.status)) throw new Error('Invalid status');
  const row = await prisma.pending.update({
    where: { id: Number(req.params.id) },
    data: { status: req.body.status },
    include: { client: true },
  });
  res.json(serializePending(row));
}));

app.delete('/api/pendings/:id', wrap(async (req, res) => {
  await prisma.pending.delete({ where: { id: Number(req.params.id) } });
  res.json({ ok: true });
}));

// ---------- tasks ----------
const serializeTask = (t) => ({
  id: t.id,
  client: t.client.name,
  name: t.name,
  details: t.details || '',
  dueDate: ymd(t.dueDate),
  status: t.status,
  notes: t.notes || '',
});

function parseTask(body) {
  const dueDate = toDate(body.dueDate);
  if (!dueDate) throw new Error('A valid due date is required');
  const name = (body.name || '').trim();
  if (!name) throw new Error('Task name is required');
  return {
    name,
    dueDate,
    details: (body.details || '').trim() || null,
    notes: (body.notes || '').trim() || null,
  };
}

app.get('/api/tasks', wrap(async (req, res) => {
  const rows = await prisma.task.findMany({
    include: { client: true },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
  });
  res.json(rows.map(serializeTask));
}));

app.post('/api/tasks', wrap(async (req, res) => {
  const data = parseTask(req.body);
  const status = TASK_STATUSES.includes(req.body.status) ? req.body.status : 'To do';
  const client = await resolveClient(req.body.client);
  const row = await prisma.task.create({
    data: { ...data, status, clientId: client.id },
    include: { client: true },
  });
  res.status(201).json(serializeTask(row));
}));

app.put('/api/tasks/:id', wrap(async (req, res) => {
  const data = parseTask(req.body);
  if (!TASK_STATUSES.includes(req.body.status)) throw new Error('Invalid status');
  const client = await resolveClient(req.body.client);
  const row = await prisma.task.update({
    where: { id: Number(req.params.id) },
    data: { ...data, status: req.body.status, clientId: client.id },
    include: { client: true },
  });
  res.json(serializeTask(row));
}));

app.patch('/api/tasks/:id/status', wrap(async (req, res) => {
  if (!TASK_STATUSES.includes(req.body.status)) throw new Error('Invalid status');
  const row = await prisma.task.update({
    where: { id: Number(req.params.id) },
    data: { status: req.body.status },
    include: { client: true },
  });
  res.json(serializeTask(row));
}));

app.delete('/api/tasks/:id', wrap(async (req, res) => {
  await prisma.task.delete({ where: { id: Number(req.params.id) } });
  res.json({ ok: true });
}));

// ---------- dashboard ----------
app.get('/api/dashboard', wrap(async (req, res) => {
  const { from, to } = req.query;
  const where = {};
  if (from || to) {
    where.date = {};
    if (from && toDate(from)) where.date.gte = toDate(from);
    if (to && toDate(to)) where.date.lte = toDate(to);
  }
  const payments = await prisma.payment.findMany({ where, include: { client: true } });

  const monthly = {};
  const perClient = {};
  let total = 0;
  for (const p of payments) {
    const month = ymd(p.date).slice(0, 7); // YYYY-MM
    monthly[month] = (monthly[month] || 0) + p.amount;
    perClient[p.client.name] = (perClient[p.client.name] || 0) + p.amount;
    total += p.amount;
  }

  // Outstanding = Pending + Partial entries (not filtered by the income date range)
  const open = await prisma.pending.findMany({ where: { status: { in: ['Pending', 'Partial'] } } });
  const today = toDate(new Date().toISOString().slice(0, 10));
  const overdue = open.filter((p) => p.dueDate < today);
  const sum = (arr) => arr.reduce((s, p) => s + p.amount, 0);

  res.json({
    total,
    count: payments.length,
    monthly: Object.entries(monthly)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, amount]) => ({ month, amount })),
    perClient: Object.entries(perClient)
      .sort(([, a], [, b]) => b - a)
      .map(([client, amount]) => ({ client, amount })),
    pending: {
      count: open.length,
      amount: sum(open),
      overdueCount: overdue.length,
      overdueAmount: sum(overdue),
    },
  });
}));

// ---------- start ----------
if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Payment tracker running on http://localhost:${port}`));
}

module.exports = app;
