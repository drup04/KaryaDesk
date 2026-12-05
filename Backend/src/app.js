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
  appendAuditEvent,
  createSession,
  deleteExpiredSessions,
  deleteSession,
  deleteUserSessions,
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
  gstAmount: z.number().nonnegative(),
  totalAmount: z.number().nonnegative(),
  amountPaid: z.number().nonnegative(),
  balanceDue: z.number().nonnegative(),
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

function validateWorkspaceTransitions(db, incoming, actorRole) {
  const currentWorkspace = getWorkspace(db);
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
    getCollection(db, 'approvals').map((item) => [item.id, item]),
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
    getCollection(db, 'auditEvents').map((event) => [event.id, event]),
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
  return origins.includes(origin) || origin === `${req.protocol}://${req.get('host')}`;
}

function audit(db, action, reference, category, result, details, actor = 'KaryaDesk API') {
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
  appendAuditEvent(db, event);
  incrementRevision(db);
  return event;
}

function calculateSummary(invoices, expenses, period, periodName) {
  const periodInvoices = invoices.filter((invoice) => invoice.period === period);
  const periodExpenses = expenses.filter((expense) => expense.period === period);
  const revenue = periodInvoices.reduce((total, invoice) => total + invoice.subtotal, 0);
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
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'OPTIONS'],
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
    limit: Number(process.env.API_RATE_LIMIT ?? 120),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
  }));

  app.get('/healthz', (_req, res) => res.status(200).json({ status: 'ok' }));
  app.get('/readyz', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.status(200).json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'not_ready' });
    }
  });

  const api = express.Router();
  app.use('/api/v1', api);

  const authenticate = (req, _res, next) => {
    const token = readSessionCookie(req);
    if (!token) return next(httpError(401, 'Sign in is required.'));
    const tokenHash = hashSessionToken(token);
    const session = getSession(db, tokenHash);
    if (!session || !session.active || Date.parse(session.expiresAt) <= Date.now()) {
      if (session) deleteSession(db, tokenHash);
      return next(httpError(401, 'Your session has expired. Sign in again.'));
    }
    req.sessionTokenHash = tokenHash;
    req.user = publicUser(session);
    return next();
  };
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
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
  api.get('/auth/setup-status', (_req, res) => res.json({
    ownerRequired: getUserCount(db) === 0,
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
    const newUser = db.transaction(() => {
      if (getUserByEmail(db, email)) {
        throw httpError(409, 'An account with that email already exists.');
      }

      const user = {
        id: randomUUID(),
        email,
        displayName: input.data.displayName,
        passwordHash,
        role: getUserCount(db) === 0 ? 'owner' : 'viewer',
        active: true,
        mustChangePassword: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      insertUser(db, user);
      createSession(db, {
        tokenHash,
        userId: user.id,
        createdAt: timestamp,
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
        lastSeenAt: timestamp,
      });
      audit(db, 'Account Registered', user.email, 'system', 'success',
        `Created ${user.role} account.`, user.displayName);
      return user;
    })();

    setSessionCookie(res, token);
    res.status(201).json({ user: publicUser(newUser) });
  });
  api.post('/auth/login', loginLimiter, async (req, res) => {
    const input = z.object({
      email: z.string().trim().email().max(254),
      password: z.string().min(1).max(128),
    }).safeParse(req.body);
    if (!input.success) throw httpError(400, 'Enter a valid email address and password.');
    const user = getUserByEmail(db, input.data.email.toLowerCase());
    const passwordMatches = user
      ? await verifyPassword(input.data.password, user.password_hash)
      : await hashPassword(input.data.password).then(() => false);
    if (!user || !passwordMatches || !user.active) {
      throw httpError(401, 'Email or password is incorrect.');
    }

    deleteExpiredSessions(db);
    const token = createSessionToken();
    const now = new Date();
    createSession(db, {
      tokenHash: hashSessionToken(token),
      userId: user.id,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
      lastSeenAt: now.toISOString(),
    });
    setSessionCookie(res, token);
    res.json({
      user: publicUser({
        ...user,
        displayName: user.display_name,
        mustChangePassword: Boolean(user.must_change_password),
      }),
    });
  });
  api.get('/auth/me', (req, res, next) => authenticate(req, res, (error) => {
    if (error) {
      if (error.status === 401) return res.status(401).json({ error: error.message });
      return next(error);
    }
    return res.json({ user: req.user });
  }));
  api.post('/auth/logout', (req, res) => {
    const token = readSessionCookie(req);
    if (token) deleteSession(db, hashSessionToken(token));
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
    const user = getUserById(db, req.user.id);
    if (!user || !await verifyPassword(input.data.currentPassword, user.password_hash)) {
      throw httpError(401, 'Current password is incorrect.');
    }
    if (input.data.currentPassword === input.data.newPassword) {
      throw httpError(400, 'Choose a password different from your current password.');
    }

    const token = createSessionToken();
    const tokenHash = hashSessionToken(token);
    const passwordHash = await hashPassword(input.data.newPassword);
    const now = new Date();
    db.transaction(() => {
      updateUser(db, user.id, {
        passwordHash,
        mustChangePassword: false,
      });
      deleteUserSessions(db, user.id);
      createSession(db, {
        tokenHash,
        userId: user.id,
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
        lastSeenAt: now.toISOString(),
      });
      audit(db, 'Account Password Changed', user.email, 'system', 'success',
        'The account password was changed.', req.user.displayName);
    })();

    setSessionCookie(res, token);
    res.json({ status: 'password_changed' });
  });

  api.use(authenticate);
  api.use((req, _res, next) => {
    if (req.user.mustChangePassword) {
      return next(httpError(403, 'Change your temporary password before continuing.'));
    }
    return next();
  });

  api.get('/users', requireRole('owner', 'admin'), (_req, res) => res.json(listUsers(db)));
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
    if (getUserByEmail(db, input.data.email)) throw httpError(409, 'An account with that email already exists.');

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
    db.transaction(() => {
      insertUser(db, newUser);
      audit(db, 'Team Account Created', newUser.email, 'system', 'success',
        `Created ${newUser.role} account. A password change is required at first sign-in.`,
        req.user.displayName);
    })();
    res.status(201).json({
      user: publicUser(newUser),
      temporaryPassword,
    });
  });
  api.patch('/users/:id', requireRole('owner', 'admin'), (req, res) => {
    const input = z.object({
      role: z.enum(ROLES).optional(),
      active: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length > 0, 'Choose a role or active state.')
      .safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const target = getUserById(db, req.params.id);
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
    if (target.role === 'owner' && (targetRole !== 'owner' || !targetActive)
      && getActiveOwnerCount(db) <= 1) {
      throw httpError(409, 'At least one active owner account must remain.');
    }

    db.transaction(() => {
      updateUser(db, target.id, input.data);
      if (input.data.active === false) deleteUserSessions(db, target.id);
      audit(db, 'Team Account Updated', target.email, 'system', 'success',
        'Changed account role or active status.', req.user.displayName);
    })();
    res.json(listUsers(db).find((user) => user.id === target.id));
  });
  api.post('/users/:id/reset-password', requireRole('owner', 'admin'), async (req, res) => {
    const target = getUserById(db, req.params.id);
    if (!target) throw httpError(404, 'Account not found.');
    if (req.user.role === 'admin' && ['owner', 'admin'].includes(target.role)) {
      throw httpError(403, 'Admins cannot reset owner or admin passwords.');
    }
    const temporaryPassword = createTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    db.transaction(() => {
      updateUser(db, target.id, {
        passwordHash,
        mustChangePassword: true,
      });
      deleteUserSessions(db, target.id);
      audit(db, 'Team Password Reset', target.email, 'system', 'success',
        'An administrator reset the account password; a change is required at next sign-in.',
        req.user.displayName);
    })();
    res.json({ status: 'password_reset', temporaryPassword });
  });

  api.get('/bootstrap', (_req, res) => res.json({
    revision: getRevision(db),
    workspace: getWorkspace(db),
  }));
  api.put('/workspace', requireRole('owner', 'admin', 'finance', 'sales'), (req, res) => {
    const input = workspaceEnvelopeSchema.safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const save = db.transaction(() => {
      if (input.data.revision !== getRevision(db)) {
        throw httpError(409, 'Workspace changed on the server. Reload before saving again.');
      }
      const transitionError = validateWorkspaceTransitions(db, input.data.workspace, req.user.role);
      if (transitionError) throw httpError(409, transitionError);
      replaceWorkspace(db, input.data.workspace);
      return getRevision(db);
    });
    res.json({ revision: save() });
  });
  api.get('/customers', (_req, res) => res.json(getCollection(db, 'customers')));
  api.get('/customers/:id', (req, res) => {
    const customer = getRecord(db, 'customers', req.params.id);
    if (!customer) throw httpError(404, 'Customer not found.');
    res.json(customer);
  });
  api.get('/products', (_req, res) => res.json(getCollection(db, 'products')));
  api.get('/invoices', (_req, res) => res.json(getCollection(db, 'invoices')));
  api.get('/invoices/:id', (req, res) => {
    const invoice = getRecord(db, 'invoices', req.params.id);
    if (!invoice) throw httpError(404, 'Invoice not found.');
    res.json(invoice);
  });
  api.get('/expenses', (_req, res) => res.json(getCollection(db, 'expenses')));
  api.get('/quotations', (_req, res) => res.json(getCollection(db, 'quotations')));
  api.get('/approvals', (_req, res) => res.json(getCollection(db, 'approvals')));
  api.get('/audit-events', (req, res) => {
    const limit = Number.parseInt(req.query.limit, 10);
    if (req.query.limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 500)) {
      throw httpError(400, 'limit must be an integer from 1 to 500.');
    }
    const events = getCollection(db, 'auditEvents')
      .sort((left, right) => Date.parse(right.timestamp.replace(' ', 'T')) - Date.parse(left.timestamp.replace(' ', 'T')));
    res.json(events.slice(0, limit || 100));
  });

  api.get('/finance/summary', (_req, res) => {
    const invoices = getCollection(db, 'invoices');
    const expenses = getCollection(db, 'expenses');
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
  api.get('/overview', (_req, res) => {
    const invoices = getCollection(db, 'invoices');
    const expenses = getCollection(db, 'expenses');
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

  api.post('/quotations', requireRole('owner', 'admin', 'sales'), (req, res) => {
    const input = quotationInputSchema.safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const customer = getRecord(db, 'customers', input.data.customerId);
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
    const quotations = getCollection(db, 'quotations');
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
    db.transaction(() => {
      insertRecord(db, 'quotations', quotation);
      audit(db, 'Quotation Created', quotation.quoteNumber, 'sales', 'success',
        `Created quotation for ${customer.companyName} (₹${quotation.grandTotal.toLocaleString('en-IN')}).`);
    })();
    res.status(201).json(quotation);
  });

  api.post('/approvals', requireRole('owner', 'admin', 'finance', 'sales'), (req, res) => {
    const body = z.array(approvalInputSchema).min(1).max(100).safeParse(req.body);
    if (!body.success) throw httpError(400, body.error.issues[0].message);
    const items = body.data.map((item) => ({
      ...item,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: 'pending',
    }));
    const queue = db.transaction(() => {
      items.forEach((item) => {
        insertRecord(db, 'approvals', item);
        audit(db, 'Action Proposed to Human Queue', item.referenceRecord, 'approval', 'info',
          `Queued sensitive proposal for review: "${item.title}" (${item.recipientName}).`);
      });
    });
    queue();
    res.status(201).json(items);
  });

  api.patch('/approvals/:id', requireRole('owner', 'admin', 'finance'), (req, res) => {
    const input = z.object({
      draftSubject: z.string().min(1).max(300).optional(),
      draftBody: z.string().min(1).max(10000).optional(),
    }).refine((value) => Object.keys(value).length > 0, 'At least one draft field is required.')
      .safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const item = getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'pending') throw httpError(409, 'Only pending proposals can be edited.');
    const updated = { ...item, ...input.data };
    db.transaction(() => {
      updateRecord(db, 'approvals', updated);
      audit(db, 'Draft Action Content Edited', item.referenceRecord, 'approval', 'info',
        `User modified draft text for "${item.title}".`);
    })();
    res.json(updated);
  });

  api.post('/approvals/:id/approve', requireRole('owner', 'admin', 'finance'), (req, res) => {
    const item = getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'pending') throw httpError(409, 'Only pending proposals can be approved.');
    const updated = { ...item, status: 'approved', reviewedAt: new Date().toISOString() };
    db.transaction(() => {
      updateRecord(db, 'approvals', updated);
      audit(db, 'Human Approval Granted', item.referenceRecord, 'approval', 'success',
        `Explicit approval given for "${item.title}". Ready for simulated dispatch.`);
    })();
    res.json(updated);
  });

  api.post('/approvals/:id/reject', requireRole('owner', 'admin', 'finance'), (req, res) => {
    const input = z.object({ reason: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const item = getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'pending') throw httpError(409, 'Only pending proposals can be rejected.');
    const updated = {
      ...item,
      status: 'rejected',
      reviewedAt: new Date().toISOString(),
      notes: input.data.reason,
    };
    db.transaction(() => {
      updateRecord(db, 'approvals', updated);
      audit(db, 'Human Action Rejected', item.referenceRecord, 'approval', 'rejected',
        `Proposal rejected by reviewer: "${item.title}". Reason: ${input.data.reason}`);
    })();
    res.json(updated);
  });

  api.post('/approvals/:id/simulate-send', requireRole('owner', 'admin', 'finance'), (req, res) => {
    const item = getRecord(db, 'approvals', req.params.id);
    if (!item) throw httpError(404, 'Approval item not found.');
    if (item.status !== 'approved') {
      throw httpError(409, 'Explicit human approval is required before simulated dispatch.');
    }
    const updated = { ...item, status: 'simulated_sent', reviewedAt: new Date().toISOString() };
    db.transaction(() => {
      updateRecord(db, 'approvals', updated);
      audit(db, 'Simulated Email Dispatch Completed', item.referenceRecord, 'simulation', 'success',
        `Simulated customer transmission to ${item.recipientEmail}. No live email was dispatched.`);
    })();
    res.json({ success: true, item: updated });
  });

  api.post('/tasks', requireRole('owner', 'admin', 'finance', 'sales'), (req, res) => {
    const input = z.object({ prompt: z.string().trim().min(1).max(1000) }).safeParse(req.body);
    if (!input.success) throw httpError(400, input.error.issues[0].message);
    const invoices = getCollection(db, 'invoices');
    const expenses = getCollection(db, 'expenses');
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
    audit(db, 'Task Executed', result.id, 'task', 'success',
      `Completed deterministic financial analysis from ${invoices.length} invoices and ${expenses.length} expense records.`);
    res.status(201).json(result);
  });

  api.post('/demo/reset', requireRole('owner'), (_req, res) => {
    if (!demoResetEnabled) throw httpError(403, 'Demo reset is disabled for this workspace.');
    replaceWorkspace(db, initialState);
    const event = audit(db, 'Demo Workspace Reset', 'GLOBAL-RESET', 'system', 'info',
      'Restored synthetic seed records, financial ledger, quotations, approvals, and audit history.');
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
