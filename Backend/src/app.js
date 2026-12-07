import { randomUUID } from 'node:crypto';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { z } from 'zod';
import { initialState } from './seed-data.ts';
import {
  createSessionToken,
  createTemporaryPassword,
  hashPassword,
  hashSessionToken,
  publicUser,
  verifyPassword,
} from './security.js';
import {
  claimInitialOwner,
  checkDatabase,
  appendAuditEvent,
  createSession,
  deleteExpiredSessions,
  deleteSession,
  deleteUserSessions,
  deleteUser,
  deleteRecord,
  getActiveOwnerCount,
  getCollection,
  getRecord,
  getRevision,
  getSession,
  getUserByEmail,
  getUserById,
  getUserCount,
  getWorkspace,
  incrementRevision,
  insertUser,
  insertRecord,
  listUsers,
  replaceWorkspace,
  updateRecord,
  updateUser,
  withTransaction,
} from './database.js';

const SESSION_COOKIE = 'karyadesk_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ROLES = ['owner', 'admin', 'finance', 'sales', 'viewer'];

const customerSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  companyName: z.string().min(1),
  contactPerson: z.string(),
  email: z.string().email(),
  phone: z.string(),
  city: z.string(),
  gstin: z.string(),
  paymentTermsDays: z.number().int().nonnegative(),
  status: z.enum(['active', 'watch', 'inactive']),
  totalOrders: z.number().int().nonnegative(),
  outstandingBalance: z.number().nonnegative(),
});

const customerInputSchema = z.object({
  companyName: z.string().trim().min(1).max(200),
  contactPerson: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(50).default(''),
  city: z.string().trim().min(1).max(200),
  gstin: z.string().trim().max(32).default(''),
  paymentTermsDays: z.number().int().min(0).max(365),
});

const productSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  category: z.string(),
  unit: z.string(),
  hsnCode: z.string(),
  unitPrice: z.number().nonnegative(),
  currentCostPrice: z.number().nonnegative(),
  previousCostPrice: z.number().nonnegative(),
  currentMarginPercent: z.number(),
  previousMarginPercent: z.number(),
});

const invoiceSchema = z.object({
  id: z.string().min(1),
  invoiceNumber: z.string().min(1),
  customerId: z.string().min(1),
  customerName: z.string().min(1),
  invoiceDate: z.string(),
  dueDate: z.string(),
  status: z.enum(['paid', 'overdue', 'pending']),
  subtotal: z.number().nonnegative(),
  discountAmount: z.number().nonnegative().optional(),
  gstAmount: z.number().nonnegative(),
  totalAmount: z.number().nonnegative(),
  amountPaid: z.number().nonnegative(),
  balanceDue: z.number().nonnegative(),
  payments: z.array(z.object({
    id: z.string().min(1),
    amount: z.number().positive(),
    receivedAt: z.string(),
    method: z.enum(['cash', 'bank_transfer', 'upi', 'card', 'cheque', 'other']),
    reference: z.string().optional(),
    notes: z.string().optional(),
  })).optional(),
  lines: z.array(z.object({
    id: z.string(),
    productId: z.string(),
    description: z.string(),
    hsnCode: z.string(),
    quantity: z.number().nonnegative(),
    unit: z.string(),
    unitPrice: z.number().nonnegative(),
    amount: z.number().nonnegative(),
  })),
  daysOverdue: z.number().int().nonnegative(),
  period: z.enum(['current', 'previous']),
});

const expenseSchema = z.object({
  id: z.string().min(1),
  expenseNumber: z.string().min(1),
  category: z.enum(['raw_materials', 'direct_labor', 'factory_overhead', 'admin_sales']),
  categoryLabel: z.string(),
  description: z.string(),
  vendorName: z.string(),
  date: z.string(),
  amount: z.number().nonnegative(),
  period: z.enum(['current', 'previous']),
});

const approvalRecordSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['customer_email', 'quotation_approval']),
  title: z.string().min(1),
  rationale: z.string(),
  recipientName: z.string(),
  recipientEmail: z.string().email(),
  referenceRecord: z.string(),
  amount: z.number().nonnegative().optional(),
  draftSubject: z.string(),
  draftBody: z.string(),
  status: z.enum(['pending', 'approved', 'rejected', 'simulated_sent']),
  createdAt: z.string(),
  reviewedAt: z.string().optional(),
  notes: z.string().optional(),
}).passthrough();

const auditEventSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string(),
  actor: z.string(),
  action: z.string(),
  recordReference: z.string(),
  category: z.enum(['task', 'calculation', 'approval', 'simulation', 'sales', 'system']),
  result: z.enum(['success', 'warning', 'rejected', 'info']),
  details: z.string(),
}).passthrough();

const quotationInputSchema = z.object({
  customerId: z.string().min(1),
  lines: z.array(z.object({
    productId: z.string().min(1),
    description: z.string().min(1),
    quantity: z.number().positive(),
    unitPrice: z.number().nonnegative(),
  })).min(1),
  discountPercent: z.number().min(0).max(100).default(0),
  gstRate: z.number().min(0).max(100).default(18),
  validUntilDate: z.string().min(1),
  notes: z.string().max(2000).optional(),
});

const paymentInputSchema = z.object({
  amount: z.number().positive(),
  receivedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  method: z.enum(['cash', 'bank_transfer', 'upi', 'card', 'cheque', 'other']).default('bank_transfer'),
  reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
});

const expenseInputSchema = z.object({
  category: z.enum(['raw_materials', 'direct_labor', 'factory_overhead', 'admin_sales']),
  description: z.string().trim().min(1).max(500),
  vendorName: z.string().trim().min(1).max(200),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().nonnegative(),
  period: z.enum(['current', 'previous']),
});

const approvalInputSchema = z.object({
  type: z.enum(['customer_email', 'quotation_approval']),
  title: z.string().min(1).max(200),
  rationale: z.string().min(1).max(2000),
  recipientName: z.string().min(1).max(200),
  recipientEmail: z.string().email(),
  referenceRecord: z.string().min(1).max(200),
  amount: z.number().nonnegative().optional(),
  draftSubject: z.string().min(1).max(300),
  draftBody: z.string().min(1).max(10000),
});

const stateSchema = z.object({
  customers: z.array(customerSchema),
  products: z.array(productSchema),
  invoices: z.array(invoiceSchema),
  expenses: z.array(expenseSchema),
  quotations: z.array(z.object({ id: z.string().min(1) }).passthrough()),
  approvals: z.array(approvalRecordSchema),
  auditEvents: z.array(auditEventSchema),
}).superRefine((state, context) => {
  for (const [collection, rows] of Object.entries(state)) {
    const ids = rows.map((row) => row.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: 'custom',
        path: [collection],
        message: 'Record IDs must be unique within each collection.',
      });
    }
  }
});

const workspaceEnvelopeSchema = z.object({
  revision: z.number().int().nonnegative(),
  workspace: stateSchema,
});

async function validateWorkspaceTransitions(db, incoming, actorRole, session) {
  const currentWorkspace = await getWorkspace(db, session);
  const writableCollections = {
    owner: ['customers', 'products', 'invoices', 'expenses', 'quotations', 'approvals', 'auditEvents'],
    admin: ['customers', 'products', 'invoices', 'expenses', 'quotations', 'approvals', 'auditEvents'],
    finance: ['approvals', 'auditEvents'],
    sales: ['quotations', 'approvals', 'auditEvents'],
    viewer: [],
  }[actorRole];

  for (const collection of Object.keys(currentWorkspace)) {
    if (!writableCollections.includes(collection)
      && JSON.stringify(currentWorkspace[collection]) !== JSON.stringify(incoming[collection])) {
      return `Your ${actorRole} role cannot change the ${collection} collection.`;
    }
  }

  const existingApprovals = new Map(
    (await getCollection(db, 'approvals', session)).map((item) => [item.id, item]),
  );
  const nextApprovals = new Map(incoming.approvals.map((item) => [item.id, item]));
  const mutableApprovalFields = new Set(['status', 'reviewedAt', 'draftSubject', 'draftBody', 'notes']);

  for (const [id, current] of existingApprovals) {
    const next = nextApprovals.get(id);
    if (!next) return 'Approvals cannot be deleted from the workspace.';
    if (actorRole === 'sales' && JSON.stringify(current) !== JSON.stringify(next)) {
      return 'Sales users may create proposals but cannot edit or decide existing proposals.';
    }

    for (const [key, value] of Object.entries(current)) {
      if (!mutableApprovalFields.has(key) && JSON.stringify(next[key]) !== JSON.stringify(value)) {
        return 'Approval proposal details cannot be changed after creation.';
      }
    }

    const allowedStatuses = {
      pending: ['pending', 'approved', 'rejected'],
      approved: ['approved', 'simulated_sent'],
      rejected: ['rejected'],
      simulated_sent: ['simulated_sent'],
    };
    if (!allowedStatuses[current.status].includes(next.status)) {
      return 'Approval status transition is not permitted.';
    }
    if (next.status === 'rejected' && !next.notes?.trim()) {
      return 'A rejection reason is required.';
    }
    if (current.status !== next.status && next.status !== 'pending' && !next.reviewedAt) {
      return 'Approval decisions must include a review timestamp.';
    }
    if (current.status !== 'pending' && (
      current.draftSubject !== next.draftSubject || current.draftBody !== next.draftBody
    )) {
      return 'Draft content cannot be changed after review.';
    }
  }

  for (const item of incoming.approvals) {
    if (!existingApprovals.has(item.id) && item.status !== 'pending') {
      return 'New approval proposals must begin in pending status.';
    }
  }

  const existingEvents = new Map(
    (await getCollection(db, 'auditEvents', session)).map((event) => [event.id, event]),
  );
  const incomingEvents = new Map(incoming.auditEvents.map((event) => [event.id, event]));
  for (const [id, event] of existingEvents) {
    if (JSON.stringify(incomingEvents.get(id)) !== JSON.stringify(event)) {
      return 'Existing audit events cannot be edited or deleted.';
    }
  }
  return null;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function requireRole(...roles) {
  return (req, _res, next) => {
    if (!roles.includes(req.user.role)) {
      return next(httpError(403, 'Your account role does not allow this action.'));
    }
    return next();
  };
}

function readSessionCookie(req) {
  const prefix = `${SESSION_COOKIE}=`;
  const entry = (req.headers.cookie || '').split(';').map((value) => value.trim())
    .find((value) => value.startsWith(prefix));
  return entry ? entry.slice(prefix.length) : null;
}

function setSessionCookie(res, token) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    'HttpOnly',
    'SameSite=Strict',
  ];
  if (process.env.COOKIE_SECURE === 'true') parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`);
}

function isAllowedBrowserOrigin(req, origins) {
  const origin = req.get('origin');
  if (!origin) return true;
  if (origin === 'null') return false;
  if (origins.includes(origin) || origin === `${req.protocol}://${req.get('host')}`) return true;
  try {
    const browserHost = new URL(origin).hostname;
    return browserHost === 'localhost' || browserHost === '127.0.0.1';
  } catch {
    return false;
  }
}

async function audit(db, action, reference, category, result, details, actor = 'KaryaDesk API', session) {
  const event = {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    actor,
    action,
    recordReference: reference,
    category,
    result,
    details,
  };
  await appendAuditEvent(db, event, session);
  await incrementRevision(db, session);
  return event;
}

async function deletePendingApprovalsForReferences(db, references, session) {
  const approvals = await getCollection(db, 'approvals', session);
  const matches = approvals.filter((item) => item.status === 'pending'
    && [item.referenceRecord, ...item.referenceRecord.split(/\s*\/\s*/)]
      .some((reference) => references.includes(reference)));
  for (const approval of matches) {
    await deleteRecord(db, 'approvals', approval.id, session);
  }
  return matches;
}

async function deleteInvoiceAndDependents(db, invoiceId, session) {
  const invoice = await getRecord(db, 'invoices', invoiceId, session);
  if (!invoice) throw httpError(404, 'Invoice not found.');
  const quotations = (await getCollection(db, 'quotations', session))
    .filter((quotation) => quotation.invoiceId === invoice.id);
  if (quotations.some((quotation) => quotation.customerId !== invoice.customerId)) {
    throw httpError(409, 'Linked quotations belong to a different customer and cannot be safely deleted.');
  }
  const references = [invoice.invoiceNumber, ...quotations.map((quotation) => quotation.quoteNumber)];
  const deletedApprovals = await deletePendingApprovalsForReferences(db, references, session);

  for (const quotation of quotations) {
    await deleteRecord(db, 'quotations', quotation.id, session);
  }
  await deleteRecord(db, 'invoices', invoice.id, session);

  const customer = await getRecord(db, 'customers', invoice.customerId, session);
  if (customer) {
    await updateRecord(db, 'customers', {
      ...customer,
      totalOrders: Math.max(0, customer.totalOrders - quotations.length),
      outstandingBalance: Math.max(0, customer.outstandingBalance - invoice.balanceDue),
    }, session);
  }

  return {
    invoice,
    deletedQuotations: quotations,
    deletedApprovals,
  };
}

function calculateSummary(invoices, expenses, period, periodName) {
  const periodInvoices = invoices.filter((invoice) => invoice.period === period);
  const periodExpenses = expenses.filter((expense) => expense.period === period);
  const revenue = periodInvoices.reduce((total, invoice) =>
    total + invoice.subtotal - (invoice.discountAmount ?? 0), 0);
  const cashReceived = periodInvoices.reduce((total, invoice) => total + invoice.amountPaid, 0);
  const sumCategory = (category) => periodExpenses
    .filter((expense) => expense.category === category)
    .reduce((total, expense) => total + expense.amount, 0);
  const rawMaterials = sumCategory('raw_materials');
  const directLabor = sumCategory('direct_labor');
  const factoryOverhead = sumCategory('factory_overhead');
  const adminSales = sumCategory('admin_sales');
  const totalExpenses = rawMaterials + directLabor + factoryOverhead + adminSales;
  const operatingProfit = revenue - totalExpenses;
  return {
    periodName,
    revenue,
    cashReceived,
    rawMaterials,
    directLabor,
    factoryOverhead,
    adminSales,
    totalExpenses,
    operatingProfit,
    operatingMarginPercent: revenue === 0 ? 0 : Math.round((operatingProfit / revenue) * 1000) / 10,
  };
}

function calculateAging(invoices) {
  const outstanding = invoices.filter((invoice) => invoice.status !== 'paid');
  const overdue = outstanding.filter((invoice) => invoice.status === 'overdue' || invoice.daysOverdue > 0);
  const brackets = { bracket1_30: 0, bracket31_60: 0, bracket61_90: 0, bracket90Plus: 0 };
  for (const invoice of overdue) {
    const bucket = invoice.daysOverdue <= 30
      ? 'bracket1_30'
      : invoice.daysOverdue <= 60
        ? 'bracket31_60'
        : invoice.daysOverdue <= 90
          ? 'bracket61_90'
          : 'bracket90Plus';
    brackets[bucket] += invoice.balanceDue;
  }
  return {
    totalOutstanding: outstanding.reduce((total, invoice) => total + invoice.balanceDue, 0),
    totalOverdue: overdue.reduce((total, invoice) => total + invoice.balanceDue, 0),
    overdueCount: overdue.length,
    currentPending: outstanding.filter((invoice) => !overdue.includes(invoice))
      .reduce((total, invoice) => total + invoice.balanceDue, 0),
    brackets,
  };
}

function pctChange(current, previous) {
  return previous === 0 ? 0 : Math.round(((current - previous) / previous) * 1000) / 10;
}

function getRequestId(req) {
  return req.id || randomUUID();
}

export function createApp(db, options = {}) {
  const app = express();
  app.set('trust proxy', 1);
  const demoResetEnabled = options.enableDemoReset ?? process.env.ENABLE_DEMO_RESET === 'true';
  const origins = (options.corsOrigins ?? process.env.CORS_ORIGINS
    ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',').map((origin) => origin.trim()).filter(Boolean);

  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  }));
  app.use(express.json({ limit: '1mb', strict: true }));
  app.use(pinoHttp({
    redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie'],
    genReqId: () => randomUUID(),
    enabled: options.logging !== false,
  }));
  app.use('/api', cors({
    origin(origin, callback) {
      if (!origin || origins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type'],
  }));
  app.use('/api', (req, _res, next) => {
    const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    if (mutating && !isAllowedBrowserOrigin(req, origins)) {
      return next(httpError(403, 'Request origin is not allowed.'));
    }
    return next();
  });
  app.use('/api', rateLimit({
    windowMs: 60_000,
    limit: options.apiRateLimit ?? Number(process.env.API_RATE_LIMIT ?? 120),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }));

  app.get('/healthz', (_req, res) => res.status(200).json({ status: 'ok' }));
  app.get('/readyz', async (req, res) => {
    try {
      await checkDatabase(db);
      res.status(200).json({ status: 'ready' });
    } catch (error) {
      req.log?.error({ err: error }, 'Database readiness check failed');
      res.status(503).json({ status: 'not_ready' });
    }
  });

  const api = express.Router();
  app.use('/api/v1', api);

  const authenticate = async (req, _res, next) => {
    const token = readSessionCookie(req);
    if (!token) return next(httpError(401, 'Sign in is required.'));
    const tokenHash = hashSessionToken(token);
    const session = await getSession(db, tokenHash);
    if (!session || !session.active || Date.parse(session.expiresAt) <= Date.now()) {
      if (session) await deleteSession(db, tokenHash);
      return next(httpError(401, 'Your session has expired. Sign in again.'));
    }
    req.sessionTokenHash = tokenHash;
    req.user = publicUser(session);
    return next();
  };
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.loginLimit ?? 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' }),
  });
  const registrationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: 'Too many registration attempts. Try again later.' }),
  });

  api.get('/health', (_req, res) => res.json({ status: 'ok', version: 'v1' }));
  api.get('/auth/setup-status', async (_req, res) => res.json({
    ownerRequired: await getUserCount(db) === 0,
  }));
  api.post('/auth/register', registrationLimiter, async (req, res) => {
    const input = z.object({
      displayName: z.string().trim().min(1).max(100),
      email: z.string().trim().email().max(254),
      password: z.string().min(12).max(128),
    }).safeParse(req.body);
    if (!input.success) {
      throw httpError(400, 'Enter your name, a valid email address, and a password between 12 and 128 characters.');
    }

    const email = input.data.email.toLowerCase();
    const passwordHash = await hashPassword(input.data.password);
    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    const now = new Date();
    const timestamp = now.toISOString();
    const createRegisteredUser = () => withTransaction(db, async (session) => {
      if (await getUserByEmail(db, email, session)) {
        throw httpError(409, 'An account with that email already exists.');
      }
      const id = randomUUID();
      const user = {
        id,
        email,
        displayName: input.data.displayName,
        passwordHash,
        role: await claimInitialOwner(db, id, session) ? 'owner' : 'viewer',
        active: true,
        mustChangePassword: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await insertUser(db, user, session);
      await createSession(db, {
        tokenHash,
        userId: user.id,
        createdAt: timestamp,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
        lastSeenAt: timestamp,
      }, session);
      await audit(db, 'Account Registered', user.email, 'system', 'success',
        `Created ${user.role} account.`, user.displayName, session);
      return user;
    });
    let newUser;
    try {
      newUser = await createRegisteredUser();
    } catch (registrationError) {
      if (registrationError.code !== 11000) throw registrationError;
      if (await getUserByEmail(db, email)) {
        throw httpError(409, 'An account with that email already exists.');
      }
      newUser = await createRegisteredUser();
    }

    setSessionCookie(res, token);
    res.status(201).json({ user: publicUser(newUser) });
  });
  api.post('/auth/login', loginLimiter, async (req, res) => {
    const input = z.object({
      email: z.string().trim().email().max(254),
      password: z.string().min(1).max(128),
    }).safeParse(req.body);
    if (!input.success) throw httpError(400, 'Enter a valid email address and password.');
    const user = await getUserByEmail(db, input.data.email.toLowerCase());
    const passwordMatches = user
      ? await verifyPassword(input.data.password, user.passwordHash)
      : await hashPassword(input.data.password).then(() => false);
    if (!user || !passwordMatches || !user.active) {
      throw httpError(401, 'Email or password is incorrect.');
    }

    await deleteExpiredSessions(db);
    const token = createSessionToken();
    const now = new Date();
    await createSession(db, {
      tokenHash: hashSessionToken(token),
      userId: user.id,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
      lastSeenAt: now.toISOString(),
    });
    setSessionCookie(res, token);
    res.json({ user: publicUser(user) });
  });
  api.get('/auth/me', authenticate, (req, res) => res.json({ user: req.user }));
  api.post('/auth/logout', async (req, res) => {
    const token = readSessionCookie(req);
    if (token) await deleteSession(db, hashSessionToken(token));
    clearSessionCookie(res);
    res.status(200).json({ status: 'signed_out' });
  });
  api.post('/auth/change-password', authenticate, async (req, res) => {
    const input = z.object({
      currentPassword: z.string().min(1).max(128),
      newPassword: z.string().min(12).max(128),
    }).safeParse(req.body);
    if (!input.success) {
      throw httpError(400, 'New passwords must be between 12 and 128 characters.');
    }
    const user = await getUserById(db, req.user.id);
    if (!user || !await verifyPassword(input.data.currentPassword, user.passwordHash)) {
      throw httpError(401, 'Current password is incorrect.');
    }
    if (input.data.currentPassword === input.data.newPassword) {
      throw httpError(400, 'Choose a password different from your current password.');
    }

    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    const passwordHash = await hashPassword(input.data.newPassword);
    const now = new Date();
    await withTransaction(db, async (session) => {
      await updateUser(db, user.id, {
        passwordHash,
        mustChangePassword: false,
      }, session);
      await deleteUserSessions(db, user.id, undefined, session);
      await createSession(db, {
        tokenHash,
        userId: user.id,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
        lastSeenAt: now.toISOString(),
      }, session);
      await audit(db, 'Account Password Changed', user.email, 'system', 'success',
        'The account password was changed.', req.user.displayName, session);
    });

    setSessionCookie(res, token);
    res.json({ status: 'password_changed' });
  });

  api.use(authenticate);
  api.use((req, _res, next) => {
    if (req.user.mustChangePassword) {
      return next(httpError(403, 'Change your temporary password before continuing.'));
    }
    if (req.user.customerId
      && !(req.method === 'GET' && req.path === '/customer-portal')) {
      return next(httpError(403, 'Customer accounts can only access their own account portal.'));
    }
    return next();
  });

  api.get('/customer-portal', async (req, res) => {
    if (!req.user.customerId) throw httpError(403, 'This account is not linked to a customer portal.');
    const customer = await getRecord(db, 'customers', req.user.customerId);
    if (!customer) throw httpError(404, 'The customer account linked to this sign-in no longer exists.');
    const [invoices, quotations] = await Promise.all([
      getCollection(db, 'invoices'),
      getCollection(db, 'quotations'),
    ]);
    res.json({
      customer,
      invoices: invoices.filter((invoice) => invoice.customerId === customer.id),
      quotations: quotations.filter((quotation) => quotation.customerId === customer.id),
    });
  });

  api.get('/users', requireRole('owner', 'admin'), async (_req, res) => res.json(await listUsers(db)));
  api.post('/users', requireRole('owner', 'admin'), async (req, res) => {
    const input = z.object({
      email: z.string().trim().email().max(254),
      displayName: z.string().trim().min(1).max(100),
      role: z.enum(ROLES),
    }).safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    if (req.user.role === 'admin' && !['finance', 'sales', 'viewer'].includes(input.data.role)) {
      throw httpError(403, 'Admins cannot create owner or admin accounts.');
    }
    if (await getUserByEmail(db, input.data.email)) {
      throw httpError(409, 'An account with that email already exists.');
    }

    const temporaryPassword = createTemporaryPassword();
    const now = new Date().toISOString();
    const newUser = {
      id: randomUUID(),
      email: input.data.email.toLowerCase(),
      displayName: input.data.displayName,
      passwordHash: await hashPassword(temporaryPassword),
      role: input.data.role,
      active: true,
      mustChangePassword: true,
      createdAt: now,
      updatedAt: now,
    };
    await withTransaction(db, async (session) => {
      await insertUser(db, newUser, session);
      await audit(db, 'Team Account Created', newUser.email, 'system', 'success',
        `Created ${newUser.role} account. A password change is required at first sign-in.`,
        req.user.displayName, session);
    });
    res.status(201).json({
      user: publicUser(newUser),
      temporaryPassword,
    });
  });
  api.patch('/users/:id', requireRole('owner', 'admin'), async (req, res) => {
    const input = z.object({
      role: z.enum(ROLES).optional(),
      active: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length > 0, 'Choose a role or active state.')
      .safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const target = await getUserById(db, req.params.id);
    if (!target) throw httpError(404, 'Account not found.');
    const targetRole = input.data.role ?? target.role;
    const targetActive = input.data.active ?? Boolean(target.active);
    if (req.user.role === 'admin'
      && (target.role === 'owner' || ['owner', 'admin'].includes(targetRole))) {
      throw httpError(403, 'Admins cannot manage owner or admin accounts.');
    }
    if (target.id === req.user.id && (!targetActive || targetRole !== target.role)) {
      throw httpError(409, 'You cannot deactivate or change the role of your own account.');
    }
    if (target.customerId && input.data.role && input.data.role !== target.role) {
      throw httpError(409, 'Customer portal accounts cannot be converted into staff accounts.');
    }
    if (target.role === 'owner' && (targetRole !== 'owner' || !targetActive)
      && await getActiveOwnerCount(db) <= 1) {
      throw httpError(409, 'At least one active owner account must remain.');
    }

    await withTransaction(db, async (session) => {
      await updateUser(db, target.id, input.data, session);
      if (input.data.active === false) await deleteUserSessions(db, target.id, undefined, session);
      await audit(db, 'Team Account Updated', target.email, 'system', 'success',
        'Changed account role or active status.', req.user.displayName, session);
    });
    res.json((await listUsers(db)).find((user) => user.id === target.id));
  });
  api.delete('/users/:id', requireRole('owner', 'admin'), async (req, res) => {
    const target = await getUserById(db, req.params.id);
    if (!target) throw httpError(404, 'Account not found.');
    if (target.id === req.user.id) {
      throw httpError(409, 'You cannot delete your own account.');
    }
    if (req.user.role === 'admin' && ['owner', 'admin'].includes(target.role)) {
      throw httpError(403, 'Admins cannot delete owner or admin accounts.');
    }
    if (target.role === 'owner' && target.active && await getActiveOwnerCount(db) <= 1) {
      throw httpError(409, 'At least one active owner account must remain.');
    }
    await withTransaction(db, async (session) => {
      await deleteUserSessions(db, target.id, undefined, session);
      await deleteUser(db, target.id, session);
      await audit(db, 'Team Account Deleted', target.email, 'system', 'warning',
        `Deleted ${target.customerId ? 'customer portal' : target.role} account.`,
        req.user.displayName, session);
    });
    res.json({ status: 'deleted' });
  });
  api.post('/users/:id/reset-password', requireRole('owner', 'admin'), async (req, res) => {
    const target = await getUserById(db, req.params.id);
    if (!target) throw httpError(404, 'Account not found.');
    if (req.user.role === 'admin' && ['owner', 'admin'].includes(target.role)) {
      throw httpError(403, 'Admins cannot reset owner or admin passwords.');
    }
    const temporaryPassword = createTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    await withTransaction(db, async (session) => {
      await updateUser(db, target.id, {
        passwordHash,
        mustChangePassword: true,
      }, session);
      await deleteUserSessions(db, target.id, undefined, session);
      await audit(db, 'Team Password Reset', target.email, 'system', 'success',
        'An administrator reset the account password; a change is required at next sign-in.',
        req.user.displayName, session);
    });
    res.json({ status: 'password_reset', temporaryPassword });
  });

  api.get('/bootstrap', async (_req, res) => res.json({
    revision: await getRevision(db),
    workspace: await getWorkspace(db),
  }));
  api.put('/workspace', requireRole('owner', 'admin', 'finance', 'sales'), async (req, res) => {
    const input = workspaceEnvelopeSchema.safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const revision = await withTransaction(db, async (session) => {
      if (input.data.revision !== await getRevision(db, session)) {
        throw httpError(409, 'Workspace changed on the server. Reload before saving again.');
      }
      const transitionError = await validateWorkspaceTransitions(
        db, input.data.workspace, req.user.role, session,
      );
      if (transitionError) throw httpError(409, transitionError);
      await replaceWorkspace(db, input.data.workspace, session);
      return getRevision(db, session);
    });
    res.json({ revision });
  });
  api.post('/workspace/clear', requireRole('owner', 'admin'), async (req, res) => {
    const event = await withTransaction(db, async (session) => {
      const portalUsers = (await listUsers(db)).filter((user) => user.customerId);
      for (const portalUser of portalUsers) {
        await deleteUserSessions(db, portalUser.id, undefined, session);
        await deleteUser(db, portalUser.id, session);
      }
      await replaceWorkspace(db, {
        customers: [],
        products: [],
        invoices: [],
        expenses: [],
        quotations: [],
        approvals: [],
        auditEvents: await getCollection(db, 'auditEvents', session),
      }, session);
      return audit(db, 'Workspace Data Cleared', 'WORKSPACE', 'system', 'warning',
        `Removed all customers, products, invoices, expenses, quotations, and approval proposals; deleted ${portalUsers.length} linked customer portal account(s). Staff accounts and the audit trail were retained.`,
        req.user.displayName, session);
    });
    res.json({ status: 'cleared', auditEvent: event });
  });
  api.get('/customers', async (_req, res) => res.json(await getCollection(db, 'customers')));
  api.get('/customers/:id', async (req, res) => {
    const customer = await getRecord(db, 'customers', req.params.id);
    if (!customer) throw httpError(404, 'Customer not found.');
    res.json(customer);
  });
  api.post('/customers', requireRole('owner', 'admin'), async (req, res) => {
    const input = customerInputSchema.safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);

    const customers = await getCollection(db, 'customers');
    const email = input.data.email.toLowerCase();
    if (customers.some((customer) => customer.email.toLowerCase() === email)) {
      throw httpError(409, 'A customer with this email already exists.');
    }

    const customer = {
      id: randomUUID(),
      code: `CUST-${String(customers.length + 1).padStart(3, '0')}`,
      ...input.data,
      email,
      status: 'active',
      totalOrders: 0,
      outstandingBalance: 0,
    };
    await withTransaction(db, async (session) => {
      await insertRecord(db, 'customers', customer, session);
      await audit(db, 'Customer Created', customer.code, 'sales', 'success',
        `Created customer account for ${customer.companyName}.`, req.user.displayName, session);
    });
    res.status(201).json(customer);
  });
  api.post('/customers/:id/portal-access', requireRole('owner', 'admin'), async (req, res) => {
    const customer = await getRecord(db, 'customers', req.params.id);
    if (!customer) throw httpError(404, 'Customer not found.');
    if (await getUserByEmail(db, customer.email)) {
      throw httpError(409, 'An account already uses this customer email address.');
    }
    const temporaryPassword = createTemporaryPassword();
    const now = new Date().toISOString();
    const portalUser = {
      id: randomUUID(),
      email: customer.email.toLowerCase(),
      displayName: customer.contactPerson,
      passwordHash: await hashPassword(temporaryPassword),
      role: 'viewer',
      customerId: customer.id,
      active: true,
      mustChangePassword: true,
      createdAt: now,
      updatedAt: now,
    };
    await withTransaction(db, async (session) => {
      await insertUser(db, portalUser, session);
      await audit(db, 'Customer Portal Access Created', customer.code, 'system', 'success',
        `Created a customer-scoped sign-in for ${customer.companyName}.`,
        req.user.displayName, session);
    });
    res.status(201).json({ user: publicUser(portalUser), temporaryPassword });
  });
  api.delete('/customers/:id', requireRole('owner', 'admin'), async (req, res) => {
    const deleted = await withTransaction(db, async (session) => {
      const customer = await getRecord(db, 'customers', req.params.id, session);
      if (!customer) throw httpError(404, 'Customer not found.');
      const invoices = (await getCollection(db, 'invoices', session))
        .filter((invoice) => invoice.customerId === customer.id);
      let deletedQuotationCount = 0;
      let deletedApprovalCount = 0;
      for (const invoice of invoices) {
        const result = await deleteInvoiceAndDependents(db, invoice.id, session);
        deletedQuotationCount += result.deletedQuotations.length;
        deletedApprovalCount += result.deletedApprovals.length;
      }
      const remainingQuotations = (await getCollection(db, 'quotations', session))
        .filter((quotation) => quotation.customerId === customer.id);
      const pendingApprovals = await deletePendingApprovalsForReferences(
        db, remainingQuotations.map((quotation) => quotation.quoteNumber), session,
      );
      for (const quotation of remainingQuotations) {
        await deleteRecord(db, 'quotations', quotation.id, session);
      }
      deletedQuotationCount += remainingQuotations.length;
      deletedApprovalCount += pendingApprovals.length;

      const portalUser = (await listUsers(db)).find((user) => user.customerId === customer.id);
      if (portalUser) {
        await deleteUserSessions(db, portalUser.id, undefined, session);
        await deleteUser(db, portalUser.id, session);
      }
      await deleteRecord(db, 'customers', customer.id, session);
      await audit(db, 'Customer Deleted', customer.code, 'sales', 'warning',
        `Deleted customer account for ${customer.companyName}, ${invoices.length} invoice(s), ${deletedQuotationCount} quotation(s), ${deletedApprovalCount} pending proposal(s), and its portal sign-in if present.`,
        req.user.displayName, session);
      return {
        invoices: invoices.length,
        quotations: deletedQuotationCount,
        pendingApprovals: deletedApprovalCount,
      };
    });
    res.json({ status: 'deleted', ...deleted });
  });
  api.get('/products', async (_req, res) => res.json(await getCollection(db, 'products')));
  api.delete('/products/:id', requireRole('owner', 'admin'), async (req, res) => {
    const product = await getRecord(db, 'products', req.params.id);
    if (!product) throw httpError(404, 'Product not found.');
    const [invoices, quotations] = await Promise.all([
      getCollection(db, 'invoices'),
      getCollection(db, 'quotations'),
    ]);
    const referenced = [...invoices, ...quotations].some((record) =>
      record.lines.some((line) => line.productId === product.id));
    if (referenced) throw httpError(409, 'This product is used by an invoice or quotation.');
    await withTransaction(db, async (session) => {
      await deleteRecord(db, 'products', product.id, session);
      await audit(db, 'Product Deleted', product.code, 'sales', 'warning',
        `Deleted product ${product.name}.`, req.user.displayName, session);
    });
    res.json({ status: 'deleted' });
  });
  api.get('/invoices', async (_req, res) => res.json(await getCollection(db, 'invoices')));
  api.get('/invoices/:id', async (req, res) => {
    const invoice = await getRecord(db, 'invoices', req.params.id);
    if (!invoice) throw httpError(404, 'Invoice not found.');
    res.json(invoice);
  });
  api.delete('/invoices/:id', requireRole('owner', 'admin'), async (req, res) => {
    const deleted = await withTransaction(db, async (session) => {
      const result = await deleteInvoiceAndDependents(db, req.params.id, session);
      const receiptTotal = (result.invoice.payments ?? []).reduce((total, payment) => total + payment.amount, 0);
      await audit(db, 'Invoice Deleted', result.invoice.invoiceNumber, 'sales', 'warning',
        `Deleted invoice for ${result.invoice.customerName}, ${result.deletedQuotations.length} linked quotation(s), ${result.invoice.payments?.length ?? 0} receipt(s) totaling ${receiptTotal}, and ${result.deletedApprovals.length} pending proposal(s).`,
        req.user.displayName, session);
      return {
        quotations: result.deletedQuotations.length,
        receipts: result.invoice.payments?.length ?? 0,
      };
    });
    res.json({ status: 'deleted', ...deleted });
  });
  api.get('/expenses', async (_req, res) => res.json(await getCollection(db, 'expenses')));
  api.post('/expenses', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const input = expenseInputSchema.safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const expenses = await getCollection(db, 'expenses');
    const expense = {
      id: randomUUID(),
      expenseNumber: `EXP-${String(expenses.length + 1).padStart(4, '0')}`,
      ...input.data,
      categoryLabel: {
        raw_materials: 'Raw Materials',
        direct_labor: 'Direct Labor',
        factory_overhead: 'Factory Overhead',
        admin_sales: 'Administration & Sales',
      }[input.data.category],
    };
    await withTransaction(db, async (session) => {
      await insertRecord(db, 'expenses', expense, session);
      await audit(db, 'Expense Created', expense.expenseNumber, 'calculation', 'success',
        `Added ${expense.categoryLabel} expense of ${expense.amount}.`,
        req.user.displayName, session);
    });
    res.status(201).json(expense);
  });
  api.delete('/expenses/:id', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const expense = await getRecord(db, 'expenses', req.params.id);
    if (!expense) throw httpError(404, 'Expense not found.');
    await withTransaction(db, async (session) => {
      await deleteRecord(db, 'expenses', expense.id, session);
      await audit(db, 'Expense Deleted', expense.expenseNumber, 'calculation', 'warning',
        `Deleted expense ${expense.description}.`, req.user.displayName, session);
    });
    res.json({ status: 'deleted' });
  });
  api.get('/quotations', async (_req, res) => res.json(await getCollection(db, 'quotations')));
  api.delete('/quotations/:id', requireRole('owner', 'admin'), async (req, res) => {
    const deleted = await withTransaction(db, async (session) => {
      const quotation = await getRecord(db, 'quotations', req.params.id, session);
      if (!quotation) throw httpError(404, 'Quotation not found.');
      const invoice = quotation.invoiceId
        ? await getRecord(db, 'invoices', quotation.invoiceId, session)
        : undefined;
      if (invoice) {
        const result = await deleteInvoiceAndDependents(db, invoice.id, session);
        const receiptTotal = (result.invoice.payments ?? []).reduce((total, payment) => total + payment.amount, 0);
        await audit(db, 'Quotation Deleted', quotation.quoteNumber, 'sales', 'warning',
          `Deleted quotation ${quotation.quoteNumber} and linked invoice ${invoice.invoiceNumber}, including ${result.invoice.payments?.length ?? 0} receipt(s) totaling ${receiptTotal}.`,
          req.user.displayName, session);
        return { invoice: invoice.invoiceNumber, receipts: result.invoice.payments?.length ?? 0 };
      }

      const pendingApprovals = await deletePendingApprovalsForReferences(db, [quotation.quoteNumber], session);
      await deleteRecord(db, 'quotations', quotation.id, session);
      await audit(db, 'Quotation Deleted', quotation.quoteNumber, 'sales', 'warning',
        `Deleted quotation for ${quotation.customerName} and ${pendingApprovals.length} pending proposal(s).`,
        req.user.displayName, session);
      return { invoice: null, receipts: 0 };
    });
    res.json({ status: 'deleted', ...deleted });
  });
  api.get('/approvals', async (_req, res) => res.json(await getCollection(db, 'approvals')));
  api.delete('/approvals/:id', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const deleted = await withTransaction(db, async (session) => {
      const approval = await getRecord(db, 'approvals', req.params.id, session);
      if (!approval) throw httpError(404, 'Approval proposal not found.');
      if (approval.status !== 'pending' && !['owner', 'admin'].includes(req.user.role)) {
        throw httpError(403, 'Only owners and admins can delete finalized approval items.');
      }
      await deleteRecord(db, 'approvals', approval.id, session);
      await audit(db, 'Approval Proposal Deleted', approval.referenceRecord, 'approval', 'warning',
        `Deleted ${approval.status} approval item "${approval.title}" created at ${approval.createdAt}.`,
        req.user.displayName, session);
      return { id: approval.id, approvalStatus: approval.status };
    });
    res.json({ status: 'deleted', ...deleted });
  });
  api.get('/audit-events', async (req, res) => {
    const limit = Number.parseInt(req.query.limit, 10);
    if (req.query.limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 500)) {
      throw httpError(400, 'limit must be an integer from 1 to 500.');
    }
    const events = (await getCollection(db, 'auditEvents'))
      .sort((left, right) => Date.parse(right.timestamp.replace(' ', 'T')) - Date.parse(left.timestamp.replace(' ', 'T')));
    res.json(events.slice(0, limit || 100));
  });
  api.delete('/audit-events/:id', requireRole('owner', 'admin'), async (req, res) => {
    const deletionEvent = await withTransaction(db, async (session) => {
      const event = await getRecord(db, 'auditEvents', req.params.id, session);
      if (!event) throw httpError(404, 'Audit event not found.');
      await deleteRecord(db, 'auditEvents', event.id, session);
      return audit(db, 'Audit Event Deleted', event.id, 'system', 'warning',
        `Deleted "${event.action}" for ${event.recordReference}, originally recorded at ${event.timestamp} by ${event.actor}.`,
        req.user.displayName, session);
    });
    res.json({ status: 'deleted', deletionEvent });
  });

  api.get('/finance/summary', async (_req, res) => {
    const [invoices, expenses] = await Promise.all([
      getCollection(db, 'invoices'),
      getCollection(db, 'expenses'),
    ]);
    const currentPeriod = calculateSummary(invoices, expenses, 'current', 'October 2026');
    const previousPeriod = calculateSummary(invoices, expenses, 'previous', 'September 2026');
    res.json({
      currentPeriod,
      previousPeriod,
      profitChangePercent: pctChange(currentPeriod.operatingProfit, previousPeriod.operatingProfit),
      rawMaterialChangePercent: pctChange(currentPeriod.rawMaterials, previousPeriod.rawMaterials),
      receivablesAging: calculateAging(invoices),
    });
  });
  api.get('/overview', async (_req, res) => {
    const [invoices, expenses] = await Promise.all([
      getCollection(db, 'invoices'),
      getCollection(db, 'expenses'),
    ]);
    const currentPeriod = calculateSummary(invoices, expenses, 'current', 'October 2026');
    const previousPeriod = calculateSummary(invoices, expenses, 'previous', 'September 2026');
    res.json({
      currentPeriod,
      previousPeriod,
      profitChangePercent: pctChange(currentPeriod.operatingProfit, previousPeriod.operatingProfit),
      receivablesAging: calculateAging(invoices),
      overdueInvoices: invoices.filter((invoice) => invoice.status === 'overdue' || invoice.daysOverdue > 0),
    });
  });

  api.post('/quotations', requireRole('owner', 'admin', 'sales'), async (req, res) => {
    const input = quotationInputSchema.safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const customer = await getRecord(db, 'customers', input.data.customerId);
    if (!customer) throw httpError(400, 'Quotation customer does not exist.');

    const lines = input.data.lines.map((line) => ({
      ...line,
      id: randomUUID(),
      amount: Math.round(line.quantity * line.unitPrice),
    }));
    const subtotal = lines.reduce((total, line) => total + line.amount, 0);
    const discountAmount = Math.round(subtotal * input.data.discountPercent / 100);
    const taxableAmount = subtotal - discountAmount;
    const gstAmount = Math.round(taxableAmount * input.data.gstRate / 100);
    const quotations = await getCollection(db, 'quotations');
    const sequence = String(quotations.length + 1).padStart(3, '0');
    const quotation = {
      id: randomUUID(),
      quoteNumber: `QT-26-${sequence}`,
      customerId: customer.id,
      customerName: customer.companyName,
      createdDate: new Date().toISOString().slice(0, 10),
      validUntilDate: input.data.validUntilDate,
      status: 'draft',
      lines,
      subtotal,
      discountPercent: input.data.discountPercent,
      discountAmount,
      gstRate: input.data.gstRate,
      gstAmount,
      grandTotal: taxableAmount + gstAmount,
      notes: input.data.notes,
    };
    await withTransaction(db, async (session) => {
      await insertRecord(db, 'quotations', quotation, session);
      await audit(db, 'Quotation Created', quotation.quoteNumber, 'sales', 'success',
        `Created quotation for ${customer.companyName} (₹${quotation.grandTotal.toLocaleString('en-IN')}).`,
        'KaryaDesk API', session);
    });
    res.status(201).json(quotation);
  });
  api.post('/quotations/:id/mark-sent', requireRole('owner', 'admin', 'sales'), async (req, res) => {
    const quotation = await getRecord(db, 'quotations', req.params.id);
    if (!quotation) throw httpError(404, 'Quotation not found.');
    if (quotation.status === 'sent_demo') {
      res.json(quotation);
      return;
    }
    if (quotation.status !== 'draft') {
      throw httpError(409, 'Only draft quotations can be marked as sent.');
    }

    const updated = { ...quotation, status: 'sent_demo' };
    await withTransaction(db, async (session) => {
      await updateRecord(db, 'quotations', updated, session);
      await audit(db, 'Quotation Marked Sent', quotation.quoteNumber, 'sales', 'success',
        `User confirmed sending quotation ${quotation.quoteNumber} to ${quotation.customerName}.`,
        req.user.displayName, session);
    });
    res.json(updated);
  });
  api.post('/quotations/:id/accept', requireRole('owner', 'admin', 'sales'), async (req, res) => {
    const result = await withTransaction(db, async (session) => {
      const quotation = await getRecord(db, 'quotations', req.params.id, session);
      if (!quotation) throw httpError(404, 'Quotation not found.');
      if (quotation.invoiceId) {
        const existingInvoice = await getRecord(db, 'invoices', quotation.invoiceId, session);
        if (existingInvoice) return { quotation, invoice: existingInvoice };
        throw httpError(409, 'The linked invoice could not be found.');
      }
      if (!['draft', 'sent_demo', 'accepted'].includes(quotation.status)) {
        throw httpError(409, 'Only an open quotation can be accepted.');
      }

      const customer = await getRecord(db, 'customers', quotation.customerId, session);
      if (!customer) throw httpError(409, 'The quotation customer could not be found.');
      const invoices = await getCollection(db, 'invoices', session);
      const products = await getCollection(db, 'products', session);
      const currentDate = new Date();
      const invoiceDate = currentDate.toISOString().slice(0, 10);
      const dueDateValue = new Date(currentDate);
      dueDateValue.setUTCDate(dueDateValue.getUTCDate() + customer.paymentTermsDays);
      const dueDate = dueDateValue.toISOString().slice(0, 10);
      const largestInvoiceNumber = invoices.reduce((largest, invoice) => {
        const sequence = Number(invoice.invoiceNumber.match(/(\d+)$/)?.[1] ?? 0);
        return Math.max(largest, sequence);
      }, 0);
      const invoice = {
        id: randomUUID(),
        invoiceNumber: `INV-${String(currentDate.getUTCFullYear()).slice(-2)}-${String(largestInvoiceNumber + 1).padStart(4, '0')}`,
        quotationId: quotation.id,
        customerId: customer.id,
        customerName: customer.companyName,
        invoiceDate,
        dueDate,
        status: 'pending',
        subtotal: quotation.subtotal,
        discountAmount: quotation.discountAmount ?? 0,
        gstAmount: quotation.gstAmount,
        totalAmount: quotation.grandTotal,
        amountPaid: 0,
        balanceDue: quotation.grandTotal,
        payments: [],
        lines: quotation.lines.map((line) => {
          const product = products.find((item) => item.id === line.productId);
          return {
            id: randomUUID(),
            productId: line.productId,
            description: line.description,
            hsnCode: product?.hsnCode ?? '',
            quantity: line.quantity,
            unit: product?.unit ?? 'pcs',
            unitPrice: line.unitPrice,
            amount: line.amount,
          };
        }),
        daysOverdue: 0,
        period: 'current',
      };
      const updatedQuotation = { ...quotation, status: 'accepted', invoiceId: invoice.id };
      const updatedCustomer = {
        ...customer,
        totalOrders: customer.totalOrders + 1,
        outstandingBalance: customer.outstandingBalance + invoice.balanceDue,
      };

      await insertRecord(db, 'invoices', invoice, session);
      await updateRecord(db, 'quotations', updatedQuotation, session);
      await updateRecord(db, 'customers', updatedCustomer, session);
      await audit(db, 'Quotation Accepted', quotation.quoteNumber, 'sales', 'success',
        `Accepted quotation ${quotation.quoteNumber} and created invoice ${invoice.invoiceNumber}.`,
        req.user.displayName, session);
      return { quotation: updatedQuotation, invoice };
    });
    res.status(201).json(result);
  });
  api.post('/invoices/:id/payments', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const input = paymentInputSchema.safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);

    const invoice = await getRecord(db, 'invoices', req.params.id);
    if (!invoice) throw httpError(404, 'Invoice not found.');
    if (input.data.amount > invoice.balanceDue) {
      throw httpError(400, 'Payment amount cannot exceed the outstanding balance.');
    }

    const payment = {
      id: randomUUID(),
      amount: input.data.amount,
      receivedAt: input.data.receivedAt ?? new Date().toISOString().slice(0, 10),
      method: input.data.method,
      ...(input.data.reference ? { reference: input.data.reference } : {}),
      ...(input.data.notes ? { notes: input.data.notes } : {}),
    };
    const updatedInvoice = {
      ...invoice,
      amountPaid: invoice.amountPaid + payment.amount,
      balanceDue: invoice.balanceDue - payment.amount,
      payments: [...(invoice.payments ?? []), payment],
    };
    const today = new Date().toISOString().slice(0, 10);
    if (updatedInvoice.balanceDue === 0) {
      updatedInvoice.status = 'paid';
      updatedInvoice.daysOverdue = 0;
    } else {
      updatedInvoice.status = invoice.dueDate < today ? 'overdue' : 'pending';
      updatedInvoice.daysOverdue = invoice.dueDate < today
        ? Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${invoice.dueDate}T00:00:00Z`)) / 86400000)
        : 0;
    }

    await withTransaction(db, async (session) => {
      const currentInvoice = await getRecord(db, 'invoices', req.params.id, session);
      if (!currentInvoice || currentInvoice.balanceDue !== invoice.balanceDue) {
        throw httpError(409, 'Invoice changed while recording payment. Reload and try again.');
      }
      await updateRecord(db, 'invoices', updatedInvoice, session);
      const customer = await getRecord(db, 'customers', invoice.customerId, session);
      if (customer) {
        await updateRecord(db, 'customers', {
          ...customer,
          outstandingBalance: Math.max(0, customer.outstandingBalance - payment.amount),
        }, session);
      }
      await audit(db, 'Payment Received', invoice.invoiceNumber, 'sales', 'success',
        `Recorded ${payment.method} receipt of ₹${payment.amount.toLocaleString('en-IN')} for invoice ${invoice.invoiceNumber}.`,
        req.user.displayName, session);
    });
    res.status(201).json({ invoice: updatedInvoice, payment });
  });

  api.post('/approvals', requireRole('owner', 'admin', 'finance', 'sales'), async (req, res) => {
    const body = z.array(approvalInputSchema).min(1).max(100).safeParse(req.body);
    if (!body.success) throw httpError(400, body.error.issues[0].message);
    const items = body.data.map((item) => ({
      ...item,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: 'pending',
    }));
    await withTransaction(db, async (session) => {
      for (const item of items) {
        await insertRecord(db, 'approvals', item, session);
        await audit(db, 'Action Proposed to Human Queue', item.referenceRecord, 'approval', 'info',
          `Queued sensitive proposal for review: "${item.title}" (${item.recipientName}).`,
          'KaryaDesk API', session);
      }
    });
    res.status(201).json(items);
  });

  api.patch('/approvals/:id', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const input = z.object({
      draftSubject: z.string().min(1).max(300).optional(),
      draftBody: z.string().min(1).max(10000).optional(),
    }).refine((value) => Object.keys(value).length > 0, 'At least one draft field is required.')
      .safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const item = await getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'pending') throw httpError(409, 'Only pending proposals can be edited.');
    const updated = { ...item, ...input.data };
    await withTransaction(db, async (session) => {
      await updateRecord(db, 'approvals', updated, session);
      await audit(db, 'Draft Action Content Edited', item.referenceRecord, 'approval', 'info',
        `User modified draft text for "${item.title}".`, 'KaryaDesk API', session);
    });
    res.json(updated);
  });

  api.post('/approvals/:id/approve', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const item = await getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'pending') throw httpError(409, 'Only pending proposals can be approved.');
    const updated = { ...item, status: 'approved', reviewedAt: new Date().toISOString() };
    await withTransaction(db, async (session) => {
      await updateRecord(db, 'approvals', updated, session);
      await audit(db, 'Human Approval Granted', item.referenceRecord, 'approval', 'success',
        `Explicit approval given for "${item.title}". Ready for simulated dispatch.`,
        'KaryaDesk API', session);
    });
    res.json(updated);
  });

  api.post('/approvals/:id/reject', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const input = z.object({ reason: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const item = await getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'pending') throw httpError(409, 'Only pending proposals can be rejected.');
    const updated = {
      ...item,
      status: 'rejected',
      reviewedAt: new Date().toISOString(),
      notes: input.data.reason,
    };
    await withTransaction(db, async (session) => {
      await updateRecord(db, 'approvals', updated, session);
      await audit(db, 'Human Action Rejected', item.referenceRecord, 'approval', 'rejected',
        `Proposal rejected by reviewer: "${item.title}". Reason: ${input.data.reason}`,
        'KaryaDesk API', session);
    });
    res.json(updated);
  });

  api.post('/approvals/:id/simulate-send', requireRole('owner', 'admin', 'finance'), async (req, res) => {
    const item = await getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'approved') {
      throw httpError(409, 'Explicit human approval is required before simulated dispatch.');
    }
    const updated = { ...item, status: 'simulated_sent', reviewedAt: new Date().toISOString() };
    await withTransaction(db, async (session) => {
      await updateRecord(db, 'approvals', updated, session);
      await audit(db, 'Simulated Email Dispatch Completed', item.referenceRecord, 'simulation', 'success',
        `Simulated customer transmission to ${item.recipientEmail}. No live email was dispatched.`,
        'KaryaDesk API', session);
    });
    res.json({ success: true, item: updated });
  });

  api.post('/tasks', requireRole('owner', 'admin', 'finance', 'sales'), async (req, res) => {
    const input = z.object({ prompt: z.string().trim().min(1).max(1000) }).safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const [invoices, expenses] = await Promise.all([
      getCollection(db, 'invoices'),
      getCollection(db, 'expenses'),
    ]);
    const currentPeriod = calculateSummary(invoices, expenses, 'current', 'October 2026');
    const previousPeriod = calculateSummary(invoices, expenses, 'previous', 'September 2026');
    const aging = calculateAging(invoices);
    const result = {
      id: randomUUID(),
      prompt: input.data.prompt,
      createdAt: new Date().toISOString(),
      status: 'completed',
      summary: {
        currentProfit: currentPeriod.operatingProfit,
        previousProfit: previousPeriod.operatingProfit,
        profitChangePercent: pctChange(currentPeriod.operatingProfit, previousPeriod.operatingProfit),
        rawMaterialChangePercent: pctChange(currentPeriod.rawMaterials, previousPeriod.rawMaterials),
        overdueAmount: aging.totalOverdue,
        evidenceRecords: [
          ...expenses.filter((expense) => expense.period === 'current' && expense.category === 'raw_materials')
            .slice(0, 2).map((expense) => ({
              id: expense.id,
              type: 'expense',
              referenceNumber: expense.expenseNumber,
              date: expense.date,
              entityName: expense.vendorName,
              amount: expense.amount,
              note: expense.description,
            })),
          ...invoices.filter((invoice) => invoice.status === 'overdue')
            .map((invoice) => ({
              id: invoice.id,
              type: 'invoice',
              referenceNumber: invoice.invoiceNumber,
              date: invoice.invoiceDate,
              entityName: invoice.customerName,
              amount: invoice.balanceDue,
              note: `${invoice.daysOverdue} days overdue.`,
            })),
        ],
      },
    };
    await withTransaction(db, (session) => audit(db, 'Task Executed', result.id, 'task', 'success',
      `Completed deterministic financial analysis from ${invoices.length} invoices and ${expenses.length} expense records.`,
      'KaryaDesk API', session));
    res.status(201).json(result);
  });

  api.post('/demo/reset', requireRole('owner'), async (_req, res) => {
    if (!demoResetEnabled) throw httpError(403, 'Demo reset is disabled for this workspace.');
    const event = await withTransaction(db, async (session) => {
      await replaceWorkspace(db, initialState, session);
      return audit(db, 'Demo Workspace Reset', 'GLOBAL-RESET', 'system', 'info',
        'Restored synthetic seed records, financial ledger, quotations, approvals, and audit history.',
        'KaryaDesk API', session);
    });
    res.json({ status: 'reset', auditEvent: event });
  });

  const frontendDist = options.frontendDist ?? process.env.FRONTEND_DIST;
  if (frontendDist) {
    const absoluteDist = path.resolve(frontendDist);
    app.use(express.static(absoluteDist, { index: false, maxAge: '1h' }));
    app.get('*splat', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      return res.sendFile(path.join(absoluteDist, 'index.html'), (error) => {
        if (error) next(error);
      });
    });
  }

  app.use((req, _res, next) => next(httpError(404, `Route not found: ${req.method} ${req.path}`)));
  app.use((error, req, res, _next) => {
    const status = Number.isInteger(error.status) ? error.status : 500;
    req.log?.error({ err: error, requestId: getRequestId(req) }, 'Request failed');
    res.status(status).json({
      error: status === 500 ? 'Internal server error.' : error.message,
      requestId: getRequestId(req),
    });
  });
  return app;
}
