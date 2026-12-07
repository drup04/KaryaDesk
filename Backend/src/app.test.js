import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import request from 'supertest';
import { createApp } from './app.js';
import { closeDatabase, createDatabase, insertUser } from './database.js';
import { hashPassword } from './security.js';

let db;
let app;
let ownerAgent;
const ownerEmail = 'owner@example.test';
const ownerPassword = 'Correct Horse Battery 2026';
let originalApprovalId;

before(async () => {
  db = await createDatabase(':memory:');
  app = createApp(db, {
    corsOrigins: 'http://localhost:5173',
    logging: false,
    enableDemoReset: true,
    loginLimit: 100,
    apiRateLimit: 1000,
  });
  ownerAgent = request.agent(app);
  const now = new Date().toISOString();
  await insertUser(db, {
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

after(async () => closeDatabase(db));

test('health is public while application data requires an authenticated session', async () => {
  const health = await request(app).get('/healthz');
  const unauthorized = await request(app).get('/api/v1/bootstrap');
  assert.equal(health.status, 200);
  assert.equal(unauthorized.status, 401);
});

test('same-origin mutations work behind Render HTTPS proxy without allowing other origins', async () => {
  const renderApp = createApp(db, {
    corsOrigins: 'http://localhost:5173',
    logging: false,
  });

  const sameOrigin = await request(renderApp).post('/api/v1/auth/logout')
    .set('Host', 'karyadesk-5.onrender.com')
    .set('Origin', 'https://karyadesk-5.onrender.com')
    .set('X-Forwarded-Proto', 'https');
  assert.equal(sameOrigin.status, 200);

  const otherOrigin = await request(renderApp).post('/api/v1/auth/logout')
    .set('Host', 'karyadesk-5.onrender.com')
    .set('Origin', 'https://untrusted.example')
    .set('X-Forwarded-Proto', 'https');
  assert.equal(otherOrigin.status, 403);
});

test('MongoDB connection errors are not hidden by SQLite fallback in production', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(createDatabase('invalid://mongodb-uri'));
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('public registration makes the first user owner and later users viewers', async () => {
  const registrationDb = await createDatabase(':memory:');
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
    const customerDenied = await browser.post('/api/v1/customers').send({
      companyName: 'Restricted Customer',
      contactPerson: 'Test User',
      email: 'restricted@example.test',
      city: 'Pune',
      paymentTermsDays: 30,
    });
    assert.equal(customerDenied.status, 403);
    const paymentDenied = await browser.post('/api/v1/invoices/not-an-invoice/payments').send({ amount: 1 });
    assert.equal(paymentDenied.status, 403);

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
    await closeDatabase(registrationDb);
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

  const customComponent = await ownerAgent.post('/api/v1/quotations').send({
    customerId: customers.body[0].id,
    lines: [{
      productId: 'custom-component-1',
      description: 'Custom machined spacer',
      quantity: 25,
      unitPrice: 120,
    }],
    validUntilDate: '2026-12-31',
  });
  assert.equal(customComponent.status, 201);
  assert.equal(customComponent.body.lines[0].description, 'Custom machined spacer');
  assert.equal(customComponent.body.grandTotal, 3540);

  const noChargeCustomComponent = await ownerAgent.post('/api/v1/quotations').send({
    customerId: customers.body[0].id,
    lines: [{
      productId: 'custom-component-no-charge',
      description: 'No-charge custom sample',
      quantity: 1,
      unitPrice: 0,
    }],
    validUntilDate: '2026-12-31',
  });
  assert.equal(noChargeCustomComponent.status, 201);
  assert.equal(noChargeCustomComponent.body.lines[0].amount, 0);
  assert.equal(noChargeCustomComponent.body.grandTotal, 0);

  const invalid = await ownerAgent.post('/api/v1/quotations').send({ customerId: '', lines: [] });
  assert.equal(invalid.status, 400);
});

test('customer API creates validated accounts and rejects duplicates', async () => {
  const response = await ownerAgent.post('/api/v1/customers').send({
    companyName: 'New Components Ltd',
    contactPerson: 'Anita Rao',
    email: 'anita@example.test',
    phone: '+91 98765 43210',
    city: 'Pune',
    gstin: '',
    paymentTermsDays: 45,
  });
  assert.equal(response.status, 201);
  assert.equal(response.body.companyName, 'New Components Ltd');
  assert.equal(response.body.status, 'active');
  assert.equal(response.body.totalOrders, 0);
  assert.equal(response.body.outstandingBalance, 0);

  const listedCustomers = await ownerAgent.get('/api/v1/customers');
  const listedCustomer = listedCustomers.body.find((customer) => customer.id === response.body.id);
  assert.ok(listedCustomer);
  const quote = await ownerAgent.post('/api/v1/quotations').send({
    customerId: listedCustomer.id,
    lines: [{ productId: 'prod-1', description: 'New customer quotation item', quantity: 2, unitPrice: 500 }],
    validUntilDate: '2027-12-31',
  });
  assert.equal(quote.status, 201);
  assert.equal(quote.body.customerId, response.body.id);
  assert.equal(quote.body.customerName, response.body.companyName);

  const duplicate = await ownerAgent.post('/api/v1/customers').send({
    companyName: 'Duplicate Account',
    contactPerson: 'Anita Rao',
    email: 'ANITA@example.test',
    city: 'Pune',
    paymentTermsDays: 30,
  });
  assert.equal(duplicate.status, 409);

  const invalid = await ownerAgent.post('/api/v1/customers').send({
    companyName: '',
    contactPerson: 'Invalid',
    email: 'not-an-email',
    city: 'Pune',
    paymentTermsDays: -1,
  });
  assert.equal(invalid.status, 400);
});

test('accepted quotations create invoices and partial payments update receivables and cash received', async () => {
  const customers = await ownerAgent.get('/api/v1/customers');
  const createdQuote = await ownerAgent.post('/api/v1/quotations').send({
    customerId: customers.body[0].id,
    lines: [{ productId: 'prod-1', description: 'Payment cycle test item', quantity: 10, unitPrice: 1000 }],
    validUntilDate: '2027-12-31',
  });
  assert.equal(createdQuote.status, 201);

  const markedSent = await ownerAgent
    .post(`/api/v1/quotations/${createdQuote.body.id}/mark-sent`)
    .send({});
  assert.equal(markedSent.status, 200);
  assert.equal(markedSent.body.status, 'sent_demo');

  const financeBefore = await ownerAgent.get('/api/v1/finance/summary');
  const accepted = await ownerAgent
    .post(`/api/v1/quotations/${createdQuote.body.id}/accept`)
    .send({});
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.quotation.status, 'accepted');
  assert.equal(accepted.body.invoice.status, 'pending');
  assert.equal(accepted.body.invoice.totalAmount, 11800);
  assert.equal(accepted.body.invoice.balanceDue, 11800);

  const duplicateAccept = await ownerAgent
    .post(`/api/v1/quotations/${createdQuote.body.id}/accept`)
    .send({});
  assert.equal(duplicateAccept.body.invoice.id, accepted.body.invoice.id);

  const partialPayment = await ownerAgent
    .post(`/api/v1/invoices/${accepted.body.invoice.id}/payments`)
    .send({ amount: 5000, method: 'upi', reference: 'UPI-TEST-1' });
  assert.equal(partialPayment.status, 201);
  assert.equal(partialPayment.body.invoice.amountPaid, 5000);
  assert.equal(partialPayment.body.invoice.balanceDue, 6800);
  assert.equal(partialPayment.body.invoice.payments.length, 1);

  const financeAfter = await ownerAgent.get('/api/v1/finance/summary');
  assert.equal(financeAfter.body.currentPeriod.revenue, financeBefore.body.currentPeriod.revenue + 10000);
  assert.equal(financeAfter.body.currentPeriod.cashReceived, financeBefore.body.currentPeriod.cashReceived + 5000);

  const finalPayment = await ownerAgent
    .post(`/api/v1/invoices/${accepted.body.invoice.id}/payments`)
    .send({ amount: 6800, method: 'bank_transfer' });
  assert.equal(finalPayment.status, 201);
  assert.equal(finalPayment.body.invoice.status, 'paid');
  assert.equal(finalPayment.body.invoice.balanceDue, 0);

  const overpayment = await ownerAgent
    .post(`/api/v1/invoices/${accepted.body.invoice.id}/payments`)
    .send({ amount: 1 });
  assert.equal(overpayment.status, 400);
});

test('admins can remove a quotation with its linked invoice and receipts', async () => {
  const customer = await ownerAgent.post('/api/v1/customers').send({
    companyName: 'Deletion Test Customer',
    contactPerson: 'Delete Contact',
    email: 'delete.customer@example.test',
    city: 'Pune',
    paymentTermsDays: 30,
  });
  const quote = await ownerAgent.post('/api/v1/quotations').send({
    customerId: customer.body.id,
    lines: [{ productId: 'prod-1', description: 'Deletion test part', quantity: 2, unitPrice: 500 }],
    validUntilDate: '2027-12-31',
  });
  const accepted = await ownerAgent.post(`/api/v1/quotations/${quote.body.id}/accept`).send({});
  assert.equal(accepted.status, 201);
  const payment = await ownerAgent.post(`/api/v1/invoices/${accepted.body.invoice.id}/payments`)
    .send({ amount: 100, method: 'cash' });
  assert.equal(payment.status, 201);
  assert.ok(payment.body.invoice.amountPaid > 0);

  const createdAdmin = await ownerAgent.post('/api/v1/users').send({
    email: 'delete-admin@example.test',
    displayName: 'Delete Admin',
    role: 'admin',
  });
  const admin = request.agent(app);
  assert.equal((await admin.post('/api/v1/auth/login').send({
    email: 'delete-admin@example.test',
    password: createdAdmin.body.temporaryPassword,
  })).status, 200);
  assert.equal((await admin.post('/api/v1/auth/change-password').send({
    currentPassword: createdAdmin.body.temporaryPassword,
    newPassword: 'Delete Admin Password 2026',
  })).status, 200);

  const deleted = await admin.delete(`/api/v1/quotations/${quote.body.id}`);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.invoice, accepted.body.invoice.invoiceNumber);
  assert.equal(deleted.body.receipts, 1);
  assert.equal((await ownerAgent.get(`/api/v1/invoices/${accepted.body.invoice.id}`)).status, 404);
  assert.equal((await ownerAgent.get('/api/v1/quotations')).body.some(
    (item) => item.id === quote.body.id,
  ), false);
  const updatedCustomer = await ownerAgent.get(`/api/v1/customers/${customer.body.id}`);
  assert.equal(updatedCustomer.body.outstandingBalance, 0);
  assert.equal(updatedCustomer.body.totalOrders, 0);

  const secondQuote = await ownerAgent.post('/api/v1/quotations').send({
    customerId: customer.body.id,
    lines: [{ productId: 'prod-1', description: 'Receivables deletion part', quantity: 1, unitPrice: 300 }],
    validUntilDate: '2027-12-31',
  });
  const secondInvoice = await ownerAgent.post(`/api/v1/quotations/${secondQuote.body.id}/accept`).send({});
  const deletedInvoice = await ownerAgent.delete(`/api/v1/invoices/${secondInvoice.body.invoice.id}`);
  assert.equal(deletedInvoice.status, 200);
  assert.equal(deletedInvoice.body.quotations, 1);
  assert.equal((await ownerAgent.get('/api/v1/quotations')).body.some(
    (item) => item.id === secondQuote.body.id,
  ), false);
});

test('deleting a customer cascades its records and revokes its portal account', async () => {
  const customer = await ownerAgent.post('/api/v1/customers').send({
    companyName: 'Customer Cascade Ltd',
    contactPerson: 'Cascade Contact',
    email: 'cascade.customer@example.test',
    city: 'Pune',
    paymentTermsDays: 30,
  });
  const quote = await ownerAgent.post('/api/v1/quotations').send({
    customerId: customer.body.id,
    lines: [{ productId: 'prod-1', description: 'Cascade part', quantity: 1, unitPrice: 1000 }],
    validUntilDate: '2027-12-31',
  });
  const accepted = await ownerAgent.post(`/api/v1/quotations/${quote.body.id}/accept`).send({});
  const approval = await ownerAgent.post('/api/v1/approvals').send([{
    type: 'customer_email',
    title: 'Cascade follow-up',
    rationale: 'Pending proposal tied to the customer invoice.',
    recipientName: customer.body.contactPerson,
    recipientEmail: customer.body.email,
    referenceRecord: `${accepted.body.invoice.invoiceNumber} / ${customer.body.companyName}`,
    draftSubject: 'Payment follow-up',
    draftBody: 'Pending draft.',
  }]);
  const portal = await ownerAgent.post(`/api/v1/customers/${customer.body.id}/portal-access`).send({});
  const customerAgent = request.agent(app);
  assert.equal((await customerAgent.post('/api/v1/auth/login').send({
    email: customer.body.email,
    password: portal.body.temporaryPassword,
  })).status, 200);

  const deleted = await ownerAgent.delete(`/api/v1/customers/${customer.body.id}`);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.invoices, 1);
  assert.equal(deleted.body.quotations, 1);
  assert.equal(deleted.body.pendingApprovals, 1);
  assert.equal((await ownerAgent.get(`/api/v1/customers/${customer.body.id}`)).status, 404);
  assert.equal((await ownerAgent.get(`/api/v1/invoices/${accepted.body.invoice.id}`)).status, 404);
  assert.equal((await ownerAgent.get('/api/v1/quotations')).body.some((item) => item.id === quote.body.id), false);
  assert.equal((await ownerAgent.get('/api/v1/approvals')).body.some(
    (item) => item.id === approval.body[0].id,
  ), false);
  assert.equal((await customerAgent.get('/api/v1/auth/me')).status, 401);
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

test('admins can delete staff accounts but cannot delete themselves or an owner', async () => {
  const createdAdmin = await ownerAgent.post('/api/v1/users').send({
    email: 'account-delete-admin@example.test',
    displayName: 'Account Delete Admin',
    role: 'admin',
  });
  const admin = request.agent(app);
  assert.equal((await admin.post('/api/v1/auth/login').send({
    email: 'account-delete-admin@example.test',
    password: createdAdmin.body.temporaryPassword,
  })).status, 200);
  assert.equal((await admin.post('/api/v1/auth/change-password').send({
    currentPassword: createdAdmin.body.temporaryPassword,
    newPassword: 'Account Delete Admin 2026',
  })).status, 200);

  const createdStaff = await admin.post('/api/v1/users').send({
    email: 'account-delete-viewer@example.test',
    displayName: 'Delete Me',
    role: 'viewer',
  });
  const staff = request.agent(app);
  assert.equal((await staff.post('/api/v1/auth/login').send({
    email: 'account-delete-viewer@example.test',
    password: createdStaff.body.temporaryPassword,
  })).status, 200);
  assert.equal((await admin.delete(`/api/v1/users/${createdAdmin.body.user.id}`)).status, 409);

  const owner = (await admin.get('/api/v1/users')).body.find((user) => user.email === ownerEmail);
  assert.equal((await admin.delete(`/api/v1/users/${owner.id}`)).status, 403);
  const removed = await admin.delete(`/api/v1/users/${createdStaff.body.user.id}`);
  assert.equal(removed.status, 200);
  assert.equal((await staff.get('/api/v1/auth/me')).status, 401);
  assert.equal((await ownerAgent.delete(`/api/v1/users/${createdAdmin.body.user.id}`)).status, 200);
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

test('owners and admins can delete activity entries and each deletion is audited', async () => {
  const ownerTask = await ownerAgent.post('/api/v1/tasks').send({ prompt: 'Owner audit deletion test.' });
  assert.equal(ownerTask.status, 201);
  const ownerEvent = (await ownerAgent.get('/api/v1/audit-events')).body.find(
    (event) => event.recordReference === ownerTask.body.id,
  );
  assert.ok(ownerEvent);

  const ownerDeletion = await ownerAgent.delete(`/api/v1/audit-events/${ownerEvent.id}`);
  assert.equal(ownerDeletion.status, 200);
  assert.equal((await ownerAgent.get('/api/v1/audit-events')).body.some(
    (event) => event.id === ownerEvent.id,
  ), false);
  assert.equal(ownerDeletion.body.deletionEvent.action, 'Audit Event Deleted');
  assert.equal(ownerDeletion.body.deletionEvent.recordReference, ownerEvent.id);

  const createdAdmin = await ownerAgent.post('/api/v1/users').send({
    email: 'audit-delete-admin@example.test',
    displayName: 'Audit Delete Admin',
    role: 'admin',
  });
  const admin = request.agent(app);
  assert.equal((await admin.post('/api/v1/auth/login').send({
    email: 'audit-delete-admin@example.test',
    password: createdAdmin.body.temporaryPassword,
  })).status, 200);
  assert.equal((await admin.post('/api/v1/auth/change-password').send({
    currentPassword: createdAdmin.body.temporaryPassword,
    newPassword: 'Audit Delete Admin Password 2026',
  })).status, 200);

  const adminTask = await admin.post('/api/v1/tasks').send({ prompt: 'Admin audit deletion test.' });
  assert.equal(adminTask.status, 201);
  const adminEvent = (await admin.get('/api/v1/audit-events')).body.find(
    (event) => event.recordReference === adminTask.body.id,
  );
  assert.ok(adminEvent);

  const adminDeletion = await admin.delete(`/api/v1/audit-events/${adminEvent.id}`);
  assert.equal(adminDeletion.status, 200);
  assert.equal((await admin.get('/api/v1/audit-events')).body.some(
    (event) => event.id === adminEvent.id,
  ), false);
  assert.equal(adminDeletion.body.deletionEvent.action, 'Audit Event Deleted');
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

test('customer portal accounts can only read their linked customer records', async () => {
  const createdCustomer = await ownerAgent.post('/api/v1/customers').send({
    companyName: 'Portal Customer',
    contactPerson: 'Portal Contact',
    email: 'portal.customer@example.test',
    city: 'Pune',
    paymentTermsDays: 30,
  });
  assert.equal(createdCustomer.status, 201);

  const access = await ownerAgent.post(`/api/v1/customers/${createdCustomer.body.id}/portal-access`).send({});
  assert.equal(access.status, 201);
  assert.equal(access.body.user.customerId, createdCustomer.body.id);
  const elevation = await ownerAgent.patch(`/api/v1/users/${access.body.user.id}`).send({ role: 'owner' });
  assert.equal(elevation.status, 409);

  const customerAgent = request.agent(app);
  const login = await customerAgent.post('/api/v1/auth/login').send({
    email: 'portal.customer@example.test',
    password: access.body.temporaryPassword,
  });
  assert.equal(login.status, 200);
  assert.equal((await customerAgent.get('/api/v1/customer-portal')).status, 403);
  const changedPassword = await customerAgent.post('/api/v1/auth/change-password').send({
    currentPassword: access.body.temporaryPassword,
    newPassword: 'Portal Customer Password 2026',
  });
  assert.equal(changedPassword.status, 200);

  const portal = await customerAgent.get('/api/v1/customer-portal');
  assert.equal(portal.status, 200);
  assert.equal(portal.body.customer.id, createdCustomer.body.id);
  assert.ok(portal.body.invoices.every((invoice) => invoice.customerId === createdCustomer.body.id));
  assert.ok(portal.body.quotations.every((quotation) => quotation.customerId === createdCustomer.body.id));
  assert.equal((await customerAgent.get('/api/v1/bootstrap')).status, 403);
  assert.equal((await customerAgent.get('/api/v1/customers')).status, 403);
  assert.equal((await ownerAgent.delete(`/api/v1/customers/${createdCustomer.body.id}`)).status, 200);
  assert.equal((await customerAgent.get('/api/v1/customer-portal')).status, 401);
});

test('expense records can be created and removed with validation', async () => {
  const preflight = await request(app).options('/api/v1/expenses/test')
    .set('Origin', 'http://localhost:5173')
    .set('Access-Control-Request-Method', 'DELETE');
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.equal(preflight.headers['access-control-allow-credentials'], 'true');
  assert.match(preflight.headers['access-control-allow-methods'], /DELETE/);

  const created = await ownerAgent.post('/api/v1/expenses').send({
    category: 'raw_materials',
    description: 'Test material',
    vendorName: 'Test Vendor',
    date: '2026-12-01',
    amount: 1250,
    period: 'current',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.amount, 1250);
  const removed = await ownerAgent.delete(`/api/v1/expenses/${created.body.id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.status, 'deleted');
  assert.equal((await ownerAgent.get('/api/v1/expenses')).body.some(
    (expense) => expense.id === created.body.id,
  ), false);

  const invalid = await ownerAgent.post('/api/v1/expenses').send({
    category: 'unknown',
    description: '',
    vendorName: '',
    date: '2026-12-01',
    amount: -1,
    period: 'current',
  });
  assert.equal(invalid.status, 400);
});

test('owners can delete approval items in every status while finance can only delete pending items', async () => {
  const createProposal = async (referenceRecord) => {
    const response = await ownerAgent.post('/api/v1/approvals').send([{
      type: 'customer_email',
      title: `Deletion test ${referenceRecord}`,
      rationale: 'Created for the deletion test.',
      recipientName: 'Test Recipient',
      recipientEmail: 'recipient@example.test',
      referenceRecord,
      draftSubject: 'Test subject',
      draftBody: 'Test message.',
    }]);
    assert.equal(response.status, 201);
    return response.body[0];
  };

  const pending = await createProposal('DELETE-APPROVAL-PENDING');
  const approved = await createProposal('DELETE-APPROVAL-APPROVED');
  assert.equal((await ownerAgent.post(`/api/v1/approvals/${approved.id}/approve`).send({})).status, 200);
  const rejected = await createProposal('DELETE-APPROVAL-REJECTED');
  assert.equal((await ownerAgent.post(`/api/v1/approvals/${rejected.id}/reject`).send({
    reason: 'Rejected during deletion test.',
  })).status, 200);
  const simulated = await createProposal('DELETE-APPROVAL-SIMULATED');
  assert.equal((await ownerAgent.post(`/api/v1/approvals/${simulated.id}/approve`).send({})).status, 200);
  assert.equal((await ownerAgent.post(`/api/v1/approvals/${simulated.id}/simulate-send`).send({})).status, 200);

  const createdFinance = await ownerAgent.post('/api/v1/users').send({
    email: 'approval-delete-finance@example.test',
    displayName: 'Approval Delete Finance',
    role: 'finance',
  });
  const finance = request.agent(app);
  assert.equal((await finance.post('/api/v1/auth/login').send({
    email: 'approval-delete-finance@example.test',
    password: createdFinance.body.temporaryPassword,
  })).status, 200);
  assert.equal((await finance.post('/api/v1/auth/change-password').send({
    currentPassword: createdFinance.body.temporaryPassword,
    newPassword: 'Approval Delete Finance 2026',
  })).status, 200);
  assert.equal((await finance.delete(`/api/v1/approvals/${approved.id}`)).status, 403);
  assert.equal((await finance.delete(`/api/v1/approvals/${rejected.id}`)).status, 403);

  const financePending = await createProposal('DELETE-APPROVAL-FINANCE-PENDING');
  const financeDelete = await finance.delete(`/api/v1/approvals/${financePending.id}`);
  assert.equal(financeDelete.status, 200);
  assert.equal(financeDelete.body.status, 'deleted');
  assert.equal(financeDelete.body.approvalStatus, 'pending');

  const deletions = [
    { item: pending, status: 'pending' },
    { item: approved, status: 'approved' },
    { item: rejected, status: 'rejected' },
    { item: simulated, status: 'simulated_sent' },
  ];
  for (const { item, status } of deletions) {
    const deleted = await ownerAgent.delete(`/api/v1/approvals/${item.id}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.status, 'deleted');
    assert.equal(deleted.body.approvalStatus, status);
    assert.equal((await ownerAgent.get('/api/v1/approvals')).body.some(
      (approval) => approval.id === item.id,
    ), false);
  }

  const auditEvents = (await ownerAgent.get('/api/v1/audit-events')).body;
  for (const item of [pending, approved, rejected, simulated, financePending]) {
    assert.ok(auditEvents.some((event) =>
      event.action === 'Approval Proposal Deleted' && event.recordReference === item.referenceRecord,
    ));
  }
});

test('admins can clear business records while staff access and audit history remain', async () => {
  const created = await ownerAgent.post('/api/v1/customers').send({
    companyName: 'Clear Test Customer',
    contactPerson: 'Clear Contact',
    email: 'clear.customer@example.test',
    city: 'Pune',
    paymentTermsDays: 15,
  });
  assert.equal(created.status, 201);
  const portal = await ownerAgent.post(`/api/v1/customers/${created.body.id}/portal-access`).send({});
  assert.equal(portal.status, 201);

  const createdAdmin = await ownerAgent.post('/api/v1/users').send({
    email: 'clear-workspace-admin@example.test',
    displayName: 'Clear Workspace Admin',
    role: 'admin',
  });
  const admin = request.agent(app);
  assert.equal((await admin.post('/api/v1/auth/login').send({
    email: 'clear-workspace-admin@example.test',
    password: createdAdmin.body.temporaryPassword,
  })).status, 200);
  assert.equal((await admin.post('/api/v1/auth/change-password').send({
    currentPassword: createdAdmin.body.temporaryPassword,
    newPassword: 'Clear Workspace Admin 2026',
  })).status, 200);

  const cleared = await admin.post('/api/v1/workspace/clear').send({});
  assert.equal(cleared.status, 200);
  const workspace = (await ownerAgent.get('/api/v1/bootstrap')).body.workspace;
  for (const collection of ['customers', 'products', 'invoices', 'expenses', 'quotations', 'approvals']) {
    assert.deepEqual(workspace[collection], []);
  }
  assert.ok(workspace.auditEvents.some((event) => event.action === 'Workspace Data Cleared'));
  assert.equal((await ownerAgent.get('/api/v1/auth/me')).body.user.role, 'owner');
  assert.equal((await admin.get('/api/v1/bootstrap')).status, 200);
  assert.equal((await request(app).post('/api/v1/auth/login').send({
    email: 'clear.customer@example.test',
    password: portal.body.temporaryPassword,
  })).status, 401);
});
