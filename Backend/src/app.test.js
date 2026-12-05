import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import request from 'supertest';
import { createApp } from './app.js';
import { createDatabase, insertUser } from './database.js';
import { hashPassword } from './security.js';

const db = createDatabase(':memory:');
const app = createApp(db, {
  corsOrigins: 'http://localhost:5173',
  logging: false,
  enableDemoReset: true,
});
const ownerAgent = request.agent(app);
const ownerEmail = 'owner@example.test';
const ownerPassword = 'Correct Horse Battery 2026';
let originalApprovalId;

before(async () => {
  const now = new Date().toISOString();
  insertUser(db, {
    id: randomUUID(),
    email: ownerEmail,
    displayName: 'Test Owner',
    passwordHash: await hashPassword(ownerPassword),
    role: 'owner',
    active: true,
    mustChangePassword: false,
    createdAt: now,
    updatedAt: now,
  });
  const login = await ownerAgent.post('/api/v1/auth/login').send({
    email: ownerEmail,
    password: ownerPassword,
  });
  assert.equal(login.status, 200);
  const approvals = await ownerAgent.get('/api/v1/approvals');
  originalApprovalId = approvals.body[0].id;
});

after(() => db.close());

test('health is public while application data requires an authenticated session', async () => {
  const health = await request(app).get('/healthz');
  const unauthorized = await request(app).get('/api/v1/bootstrap');
  assert.equal(health.status, 200);
  assert.equal(unauthorized.status, 401);
});

test('public registration makes the first user owner and later users viewers', async () => {
  const registrationDb = createDatabase(':memory:');
  const registrationApp = createApp(registrationDb, { logging: false });
  const browser = request.agent(registrationApp);
  try {
    const first = await browser.post('/api/v1/auth/register').send({
      displayName: 'First Owner',
      email: 'first@example.test',
      password: 'First Secure Passphrase 2026',
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.user.role, 'owner');
    assert.equal((await browser.get('/api/v1/auth/me')).body.user.email, 'first@example.test');
    assert.equal((await browser.get('/api/v1/auth/setup-status')).body.ownerRequired, false);

    const second = await browser.post('/api/v1/auth/register').send({
      displayName: 'New Viewer',
      email: 'viewer@example.test',
      password: 'Another Secure Passphrase 2026',
    });
    assert.equal(second.status, 201);
    assert.equal(second.body.user.role, 'viewer');
    assert.equal((await browser.get('/api/v1/users')).status, 403);

    const duplicate = await browser.post('/api/v1/auth/register').send({
      displayName: 'Duplicate User',
      email: 'FIRST@example.test',
      password: 'Another Secure Passphrase 2026',
    });
    assert.equal(duplicate.status, 409);

    const weakPassword = await request(registrationApp).post('/api/v1/auth/register').send({
      displayName: 'Weak Password',
      email: 'weak@example.test',
      password: 'short',
    });
    assert.equal(weakPassword.status, 400);
  } finally {
    registrationDb.close();
  }
});

test('login uses generic credential errors and sessions are revocable', async () => {
  const wrongPassword = await request(app).post('/api/v1/auth/login').send({
    email: ownerEmail,
    password: 'wrong password',
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.body.error, 'Email or password is incorrect.');

  const logout = await ownerAgent.post('/api/v1/auth/logout').send({});
  assert.equal(logout.status, 200);
  assert.equal((await ownerAgent.get('/api/v1/bootstrap')).status, 401);
  const relogin = await ownerAgent.post('/api/v1/auth/login').send({
    email: ownerEmail,
    password: ownerPassword,
  });
  assert.equal(relogin.status, 200);
});

test('server-side finance totals reconcile to the demo ledger', async () => {
  const response = await ownerAgent.get('/api/v1/finance/summary');
  assert.equal(response.status, 200);
  assert.equal(response.body.currentPeriod.revenue, 4740000);
  assert.equal(response.body.currentPeriod.operatingProfit, 690000);
  assert.equal(response.body.previousPeriod.operatingProfit, 810000);
  assert.equal(response.body.profitChangePercent, -14.8);
  assert.equal(response.body.rawMaterialChangePercent, 18.4);
  assert.equal(response.body.receivablesAging.totalOverdue, 420000);
});

test('simulated dispatch is rejected until a human approves the item', async () => {
  const blocked = await ownerAgent
    .post(`/api/v1/approvals/${originalApprovalId}/simulate-send`)
    .send({});
  assert.equal(blocked.status, 409);

  const approved = await ownerAgent
    .post(`/api/v1/approvals/${originalApprovalId}/approve`)
    .send({});
  assert.equal(approved.status, 200);
  assert.equal(approved.body.status, 'approved');

  const sent = await ownerAgent
    .post(`/api/v1/approvals/${originalApprovalId}/simulate-send`)
    .send({});
  assert.equal(sent.status, 200);
  assert.equal(sent.body.item.status, 'simulated_sent');
});

test('quotation API validates inputs and calculates totals on the server', async () => {
  const customers = await ownerAgent.get('/api/v1/customers');
  const response = await ownerAgent.post('/api/v1/quotations').send({
    customerId: customers.body[0].id,
    lines: [{ productId: 'prod-1', description: 'Precision bushing', quantity: 100, unitPrice: 450 }],
    discountPercent: 5,
    gstRate: 18,
    validUntilDate: '2026-12-31',
  });
  assert.equal(response.status, 201);
  assert.equal(response.body.subtotal, 45000);
  assert.equal(response.body.discountAmount, 2250);
  assert.equal(response.body.gstAmount, 7695);
  assert.equal(response.body.grandTotal, 50445);

  const invalid = await ownerAgent.post('/api/v1/quotations').send({ customerId: '', lines: [] });
  assert.equal(invalid.status, 400);
});

test('team roles are enforced and temporary passwords must be changed', async () => {
  const created = await ownerAgent.post('/api/v1/users').send({
    email: 'viewer@example.test',
    displayName: 'Read Only',
    role: 'viewer',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.user.mustChangePassword, true);
  assert.ok(created.body.temporaryPassword.length >= 24);

  const viewer = request.agent(app);
  const login = await viewer.post('/api/v1/auth/login').send({
    email: 'viewer@example.test',
    password: created.body.temporaryPassword,
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePassword, true);
  assert.equal((await viewer.get('/api/v1/bootstrap')).status, 403);

  const changed = await viewer.post('/api/v1/auth/change-password').send({
    currentPassword: created.body.temporaryPassword,
    newPassword: 'My Secure Passphrase 2026',
  });
  assert.equal(changed.status, 200);
  assert.equal((await viewer.get('/api/v1/bootstrap')).status, 200);
  assert.equal((await viewer.post('/api/v1/tasks').send({ prompt: 'Run analysis.' })).status, 403);
  assert.equal((await viewer.put('/api/v1/workspace').send({})).status, 403);
});

test('administrators cannot create or reset privileged accounts', async () => {
  const created = await ownerAgent.post('/api/v1/users').send({
    email: 'admin@example.test',
    displayName: 'Test Admin',
    role: 'admin',
  });
  assert.equal(created.status, 201);

  const admin = request.agent(app);
  const login = await admin.post('/api/v1/auth/login').send({
    email: 'admin@example.test',
    password: created.body.temporaryPassword,
  });
  assert.equal(login.status, 200);
  const passwordChange = await admin.post('/api/v1/auth/change-password').send({
    currentPassword: created.body.temporaryPassword,
    newPassword: 'Admin Secure Passphrase 2026',
  });
  assert.equal(passwordChange.status, 200);

  const newAdmin = await admin.post('/api/v1/users').send({
    email: 'another-admin@example.test',
    displayName: 'Another Admin',
    role: 'admin',
  });
  const newOwner = await admin.post('/api/v1/users').send({
    email: 'another-owner@example.test',
    displayName: 'Another Owner',
    role: 'owner',
  });
  const peerAdmin = await ownerAgent.post('/api/v1/users').send({
    email: 'peer-admin@example.test',
    displayName: 'Peer Admin',
    role: 'admin',
  });
  const owner = (await ownerAgent.get('/api/v1/users')).body.find((user) => user.email === ownerEmail);
  const resetOwner = await admin.post(`/api/v1/users/${owner.id}/reset-password`).send({});
  const resetAdmin = await admin.post(`/api/v1/users/${peerAdmin.body.user.id}/reset-password`).send({});
  assert.equal(newAdmin.status, 403);
  assert.equal(newOwner.status, 403);
  assert.equal(resetOwner.status, 403);
  assert.equal(resetAdmin.status, 403);
});

test('sales can propose drafts but cannot edit existing drafts or approve them', async () => {
  const created = await ownerAgent.post('/api/v1/users').send({
    email: 'sales@example.test',
    displayName: 'Test Sales',
    role: 'sales',
  });
  const sales = request.agent(app);
  const login = await sales.post('/api/v1/auth/login').send({
    email: 'sales@example.test',
    password: created.body.temporaryPassword,
  });
  assert.equal(login.status, 200);
  const passwordChange = await sales.post('/api/v1/auth/change-password').send({
    currentPassword: created.body.temporaryPassword,
    newPassword: 'Sales Secure Passphrase 2026',
  });
  assert.equal(passwordChange.status, 200);

  const proposal = await sales.post('/api/v1/approvals').send([{
    type: 'customer_email',
    title: 'Sales follow-up proposal',
    rationale: 'A new customer follow-up draft.',
    recipientName: 'Test Recipient',
    recipientEmail: 'recipient@example.test',
    referenceRecord: 'SALES-1',
    draftSubject: 'Follow-up',
    draftBody: 'Draft only.',
  }]);
  const edit = await sales.patch(`/api/v1/approvals/${originalApprovalId}`).send({
    draftSubject: 'Unauthorized edit',
  });
  const approve = await sales.post(`/api/v1/approvals/${originalApprovalId}/approve`).send({});
  assert.equal(proposal.status, 201);
  assert.equal(edit.status, 403);
  assert.equal(approve.status, 403);
});

test('demo reset is disabled unless explicitly enabled', async () => {
  const configuredResetValue = process.env.ENABLE_DEMO_RESET;
  delete process.env.ENABLE_DEMO_RESET;
  const restrictedApp = createApp(db, { logging: false });
  if (configuredResetValue !== undefined) process.env.ENABLE_DEMO_RESET = configuredResetValue;
  const owner = request.agent(restrictedApp);
  const login = await owner.post('/api/v1/auth/login').send({
    email: ownerEmail,
    password: ownerPassword,
  });
  assert.equal(login.status, 200);
  const reset = await owner.post('/api/v1/demo/reset').send({});
  assert.equal(reset.status, 403);
});

test('audit event query is bounded and returns most recent entries first', async () => {
  const task = await ownerAgent.post('/api/v1/tasks').send({ prompt: 'Check the financial position.' });
  assert.equal(task.status, 201);
  const response = await ownerAgent.get('/api/v1/audit-events?limit=2');
  assert.equal(response.status, 200);
  assert.equal(response.body.length, 2);
  assert.equal(response.body[0].recordReference, task.body.id);

  const invalid = await ownerAgent.get('/api/v1/audit-events?limit=501');
  assert.equal(invalid.status, 400);
});

test('workspace writes enforce revisions, role boundaries, and approval transitions', async () => {
  const bootstrap = await ownerAgent.get('/api/v1/bootstrap');
  const state = bootstrap.body.workspace;
  const accepted = await ownerAgent.put('/api/v1/workspace').send({
    revision: bootstrap.body.revision,
    workspace: state,
  });
  assert.equal(accepted.status, 200);

  const stale = await ownerAgent.put('/api/v1/workspace').send({
    revision: bootstrap.body.revision,
    workspace: state,
  });
  assert.equal(stale.status, 409);

  const proposal = await ownerAgent.post('/api/v1/approvals').send([{
    type: 'customer_email',
    title: 'Test approval',
    rationale: 'Check the approval gate.',
    recipientName: 'Test Recipient',
    recipientEmail: 'recipient@example.test',
    referenceRecord: 'TEST-1',
    draftSubject: 'Test',
    draftBody: 'Test body',
  }]);
  assert.equal(proposal.status, 201);
  const afterProposal = await ownerAgent.get('/api/v1/bootstrap');
  const bypassAttempt = structuredClone(afterProposal.body.workspace);
  const newItem = bypassAttempt.approvals.find((item) => item.id === proposal.body[0].id);
  newItem.status = 'simulated_sent';
  newItem.reviewedAt = new Date().toISOString();
  const bypass = await ownerAgent.put('/api/v1/workspace').send({
    revision: afterProposal.body.revision,
    workspace: bypassAttempt,
  });
  assert.equal(bypass.status, 409);

  const auditRemoval = structuredClone(afterProposal.body.workspace);
  auditRemoval.auditEvents.pop();
  const tamperedAudit = await ownerAgent.put('/api/v1/workspace').send({
    revision: afterProposal.body.revision,
    workspace: auditRemoval,
  });
  assert.equal(tamperedAudit.status, 409);

  const duplicateState = structuredClone(state);
  duplicateState.customers.push(duplicateState.customers[0]);
  const invalid = await ownerAgent.put('/api/v1/workspace').send({
    revision: afterProposal.body.revision,
    workspace: duplicateState,
  });
  assert.equal(invalid.status, 400);
});

test('demo reset restores seed records and records the reset event', async () => {
  const reset = await ownerAgent.post('/api/v1/demo/reset').send({});
  assert.equal(reset.status, 200);
  const bootstrap = await ownerAgent.get('/api/v1/bootstrap');
  assert.equal(bootstrap.body.workspace.approvals[0].status, 'pending');
  assert.ok(bootstrap.body.workspace.auditEvents.some(
    (event) => event.recordReference === 'GLOBAL-RESET',
  ));
});
