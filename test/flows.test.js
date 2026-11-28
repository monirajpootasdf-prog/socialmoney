'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../server');

test('migrates existing databases for worker controls and task links', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worknest-migration-test-'));
  const legacyDb = new DatabaseSync(path.join(dir, 'app.sqlite'));
  legacyDb.exec(`CREATE TABLE users (
    id INTEGER PRIMARY KEY, mobile TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'worker', plan INTEGER, balance INTEGER NOT NULL DEFAULT 0,
    referral_code TEXT UNIQUE, referred_by INTEGER REFERENCES users(id), last_activity TEXT NOT NULL,
    notice TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  );
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY, date TEXT NOT NULL, plan INTEGER NOT NULL, title TEXT NOT NULL,
    instructions TEXT NOT NULL, reward INTEGER NOT NULL, screenshot INTEGER NOT NULL DEFAULT 0
  );`);
  legacyDb.close();
  const { db } = createApp({ dataDir: dir, adminMobile: '9000000000', adminPassword: 'a-secure-admin-password' });
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const userColumns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
  const taskColumns = db.prepare('PRAGMA table_info(tasks)').all().map(column => column.name);
  assert.ok(userColumns.includes('blocked'));
  assert.ok(userColumns.includes('deleted_at'));
  assert.ok(userColumns.includes('must_change_password'));
  assert.ok(taskColumns.includes('link'));
});

test('copies the previous SQLite database into a new persistent data directory once', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worknest-disk-migration-test-'));
  const legacyDir = path.join(dir, 'data');
  const persistentDir = path.join(dir, 'persistent');
  let legacyDb;
  let migratedDb;
  let reopenedDb;
  t.after(() => {
    if (reopenedDb) reopenedDb.close();
    if (migratedDb) migratedDb.close();
    if (legacyDb) legacyDb.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const legacy = createApp({ dataDir: legacyDir, adminMobile: '9000000000', adminPassword: 'a-secure-admin-password' });
  legacyDb = legacy.db;
  legacy.db.prepare('INSERT INTO registration_keys (key_hash,kind,plan,key_text,created_at) VALUES (?,?,?,?,?)')
    .run('legacy-key-hash', 'registration', 999, 'LEGACY-KEY', new Date().toISOString());
  assert.ok(fs.existsSync(path.join(legacyDir, 'app.sqlite-wal')));

  const migrated = createApp({
    dataDir: persistentDir,
    legacyDataDir: legacyDir,
    adminMobile: '9000000000',
    adminPassword: 'a-secure-admin-password'
  });
  migratedDb = migrated.db;
  assert.equal(migrated.db.prepare('SELECT key_text FROM registration_keys').get().key_text, 'LEGACY-KEY');

  legacy.db.prepare("UPDATE registration_keys SET key_text='CHANGED-LEGACY-KEY'").run();
  const reopened = createApp({ dataDir: persistentDir, legacyDataDir: legacyDir, adminMobile: '9000000000', adminPassword: 'a-secure-admin-password' });
  reopenedDb = reopened.db;
  assert.equal(reopened.db.prepare('SELECT key_text FROM registration_keys').get().key_text, 'LEGACY-KEY');
});

test('registration, task review, withdrawal, renewal and webinar flows', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worknest-test-'));
  const { app, db } = createApp({ dataDir: dir, adminMobile: '9000000000', adminPassword: 'a-secure-admin-password' });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(url, { method = 'GET', body, cookie } = {}) {
    const headers = { origin: base };
    if (cookie) headers.cookie = cookie;
    if (body && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; body = JSON.stringify(body); }
    const response = await fetch(base + url, { method, headers, body });
    const result = await response.json();
    return { status: response.status, result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const post = (url, body, cookie) => request(url, { method: 'POST', body, cookie });
  assert.equal((await request('/api/config')).result.whatsapp, '916269065434');
  const adminPage = await fetch(base + '/admin');
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /Admin Login/);
  const homePage = await fetch(base + '/');
  assert.equal(homePage.status, 200);
  assert.doesNotMatch(await homePage.text(), /Admin Login|href="\/admin"/);
  assert.equal((await post('/api/login', { mobile: '9000000000', password: 'a-secure-admin-password' })).status, 401);
  const adminLogin = await post('/api/admin/login', { mobile: '9000000000', password: 'a-secure-admin-password' });
  const admin = adminLogin.cookie;
  assert.ok(admin);
  assert.equal(adminLogin.result.role, 'admin');
  const adminDashboardPage = await fetch(base + '/admin', { headers: { cookie: admin } });
  assert.match(await adminDashboardPage.text(), /id="dashboard"/);
  const key1 = (await post('/api/admin/keys', { kind: 'registration', plan: 999 }, admin)).result;
  const bulkKeys = (await post('/api/admin/keys', { kind: 'registration', plan: 1999, count: 3 }, admin)).result;
  assert.equal(bulkKeys.count, 3);
  assert.equal(bulkKeys.keys.length, 3);
  assert.equal(new Set(bulkKeys.keys.map(item => item.key)).size, 3);
  assert.ok(bulkKeys.keys.every(item => !Object.hasOwn(item, 'password')));
  assert.equal((await post('/api/admin/keys', { kind: 'registration', plan: 999, count: 101 }, admin)).status, 400);
  assert.equal((await post('/api/register', { mobile: '9111111111', name: 'First', key: key1.key })).status, 400);
  for (const password of ['A1a!xyz', 'lowercase123!', 'UPPERCASE123!', 'Mixedcase!!', 'Mixedcase123']) {
    assert.equal((await post('/api/register', { mobile: '9111111111', name: 'First', key: key1.key, password })).status, 400);
  }
  const firstPassword = 'WorkerPass123!';
  assert.equal((await post('/api/register', { mobile: '9111111111', name: 'First', key: key1.key, password: firstPassword })).status, 200);
  assert.equal((await post('/api/admin/login', { mobile: '9111111111', password: firstPassword })).status, 401);
  assert.equal((await post('/api/register', { mobile: '9222222222', name: 'Second', key: key1.key, password: firstPassword })).status, 400);
  const first = (await post('/api/login', { mobile: '9111111111', password: firstPassword })).cookie;
  const workerAdminPage = await fetch(base + '/admin', { headers: { cookie: first } });
  assert.match(await workerAdminPage.text(), /Admin Login/);
  const firstMe = (await request('/api/me', { cookie: first })).result;
  const key2 = (await post('/api/admin/keys', { kind: 'registration', plan: 1999 }, admin)).result;
  const secondPassword = 'SecondPass456!';
  assert.equal((await post('/api/register', { mobile: '9222222222', name: 'Second', key: key2.key, password: secondPassword, referral: firstMe.referral_code })).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 100);
  const second = (await post('/api/login', { mobile: '9222222222', password: secondPassword })).cookie;
  const secondMe = (await request('/api/me', { cookie: second })).result;
  const keyHistory = (await request('/api/admin', { cookie: admin })).result.keys;
  const redeemedKey = keyHistory.find(item => item.key === key1.key);
  assert.equal(redeemedKey.used_at !== null, true);
  assert.equal(redeemedKey.mobile, '9111111111');
  assert.equal(keyHistory.find(item => item.key === bulkKeys.keys[0].key).used_at, null);
  assert.equal((await request('/api/admin', { cookie: first })).status, 403);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const task = { plan: 999, date: day, title: 'Test task', instructions: 'Complete it', reward: 10, screenshot: true, link: 'https://example.com/task' };
  assert.equal((await post('/api/admin/tasks', { ...task, link: 'javascript:alert(1)' }, admin)).status, 400);
  assert.equal((await post('/api/admin/tasks', task, admin)).status, 200);
  assert.equal((await post('/api/admin/tasks', { ...task, reward: 11 }, admin)).status, 400);
  assert.equal((await post('/api/admin/tasks', { ...task, reward: 9 }, admin)).status, 400);
  assert.equal((await post('/api/admin/tasks', { ...task, date: '2099-02-31' }, admin)).status, 400);
  const workerTasks = (await request('/api/worker', { cookie: first })).result.tasks;
  assert.equal(workerTasks[0].link, task.link);
  const taskId = workerTasks[0].id;
  assert.equal((await post(`/api/tasks/${taskId}/submit`, new FormData(), first)).status, 400);
  const screenshot = new FormData();
  screenshot.append('screenshot', new Blob(['image'], { type: 'image/png' }), 'proof.png');
  assert.equal((await post(`/api/tasks/${taskId}/submit`, screenshot, first)).status, 200);
  assert.equal((await post(`/api/admin/tasks/${taskId}/delete`, {}, admin)).status, 400);
  const submission = (await request('/api/admin', { cookie: admin })).result.submissions[0];
  assert.equal(submission.has_screenshot, 1);
  const screenshotPreview = await fetch(`${base}/api/admin/submissions/${submission.id}/screenshot`, { headers: { cookie: admin } });
  assert.equal(screenshotPreview.status, 200);
  assert.match(screenshotPreview.headers.get('content-type'), /image\/png/);
  assert.equal(screenshotPreview.headers.get('content-disposition'), 'inline');
  assert.equal((await post(`/api/admin/submissions/${submission.id}`, { status: 'approved' }, admin)).status, 200);
  assert.equal((await post(`/api/admin/submissions/${submission.id}`, { status: 'approved' }, admin)).status, 400);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 110);
  assert.equal((await request('/api/admin', { cookie: admin })).result.summary.task_rewards_today, 10);
  assert.equal((await post('/api/withdrawals', { amount: 999, method: 'UPI', details: 'id@upi' }, first)).status, 400);
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 400);
  db.prepare('UPDATE users SET balance=1000 WHERE mobile=?').run('9111111111');
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 0);
  const withdrawal = (await request('/api/admin', { cookie: admin })).result.withdrawals[0];
  assert.equal((await post(`/api/admin/withdrawals/${withdrawal.id}`, { status: 'rejected' }, admin)).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 1000);
  assert.equal((await post(`/api/admin/withdrawals/${withdrawal.id}`, { status: 'rejected' }, admin)).status, 400);
  db.prepare('UPDATE users SET last_activity=? WHERE mobile=?').run(new Date(Date.now() - 11 * 86400000).toISOString(), '9111111111');
  assert.equal((await request('/api/me', { cookie: first })).result.expired, true);
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 200);
  const renewal = (await post('/api/admin/keys', { kind: 'renewal', mobile: '9111111111' }, admin)).result;
  assert.equal(renewal.amount, 299.7);
  assert.equal((await post('/api/renew', { key: renewal.key }, second)).status, 400);
  assert.equal((await post('/api/renew', { key: renewal.key }, first)).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).result.expired, false);
  assert.equal((await post('/api/renew', { key: renewal.key }, first)).status, 400);
  assert.equal((await post('/api/admin/tasks', { ...task, plan: 1999, reward: 13, screenshot: false, link: '' }, admin)).status, 200);
  const secondTask = (await request('/api/worker', { cookie: second })).result.tasks[0];
  assert.equal((await post(`/api/tasks/${secondTask.id}/submit`, new FormData(), second)).status, 200);
  db.prepare('UPDATE users SET last_activity=? WHERE mobile=?').run(new Date(Date.now() - 11 * 86400000).toISOString(), '9222222222');
  const lateSubmission = (await request('/api/admin', { cookie: admin })).result.submissions.find(s => s.mobile === '9222222222');
  assert.equal((await post(`/api/admin/submissions/${lateSubmission.id}`, { status: 'approved' }, admin)).status, 200);
  assert.equal((await request('/api/me', { cookie: second })).result.expired, true);
  assert.equal((await request('/api/me', { cookie: second })).result.balance, 13);
  assert.equal((await post('/api/admin/webinars', { title: 'Session', starts_at: new Date().toISOString(), link: 'https://example.com/meeting' }, admin)).status, 200);
  let webinar = (await request('/api/worker', { cookie: first })).result.webinars[0];
  assert.equal(webinar.link, null);
  assert.equal((await post(`/api/webinars/${webinar.id}/request`, {}, first)).status, 200);
  const webinarRequest = (await request('/api/admin', { cookie: admin })).result.webinarRequests[0];
  assert.equal((await post(`/api/admin/webinar-requests/${webinarRequest.id}`, { status: 'approved' }, admin)).status, 200);
  webinar = (await request('/api/worker', { cookie: first })).result.webinars[0];
  assert.equal(webinar.link, 'https://example.com/meeting');
  const summary = (await request('/api/admin', { cookie: admin })).result.summary;
  assert.equal(summary.income, 999 + 1999 + 299.7 + 99);
  assert.equal(summary.payout, 0);
  const invalidOrigin = await fetch(base + '/api/login', { method: 'POST', headers: { origin: 'https://wrong.example', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(invalidOrigin.status, 403);
  const workerId = firstMe.id;
  assert.equal((await post(`/api/admin/users/${workerId}/block`, { blocked: true }, admin)).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).status, 401);
  assert.equal((await post('/api/login', { mobile: '9111111111', password: firstPassword })).status, 401);
  assert.equal((await post(`/api/admin/users/${workerId}/block`, { blocked: false }, admin)).status, 200);
  const unblockedLogin = await post('/api/login', { mobile: '9111111111', password: firstPassword });
  assert.equal(unblockedLogin.status, 200);
  assert.equal((await post(`/api/admin/users/${workerId}/delete`, {}, admin)).status, 200);
  assert.equal((await request('/api/me', { cookie: unblockedLogin.cookie })).status, 401);
  const finalAdminData = (await request('/api/admin', { cookie: admin })).result;
  assert.equal(finalAdminData.users.some(user => user.id === workerId), false);
  assert.ok(finalAdminData.ledger.some(entry => entry.mobile === '9111111111'));
  const reset = await post(`/api/admin/users/${secondMe.id}/reset-password`, {}, admin);
  assert.equal(reset.status, 200);
  const temporaryPassword = reset.result.temporaryPassword;
  assert.match(temporaryPassword, /[A-Z]/);
  assert.match(temporaryPassword, /[a-z]/);
  assert.match(temporaryPassword, /\d/);
  assert.match(temporaryPassword, /[^A-Za-z0-9\s]/);
  assert.notEqual(db.prepare('SELECT password FROM users WHERE id=?').get(secondMe.id).password, temporaryPassword);
  assert.equal((await request('/api/me', { cookie: second })).status, 401);
  const temporaryLogin = await post('/api/login', { mobile: '9222222222', password: temporaryPassword });
  assert.equal(temporaryLogin.status, 200);
  assert.equal((await request('/api/me', { cookie: temporaryLogin.cookie })).result.must_change_password, true);
  assert.equal((await request('/api/worker', { cookie: temporaryLogin.cookie })).status, 403);
  assert.equal((await post('/api/password', { current: temporaryPassword, password: 'WeakPass123' }, temporaryLogin.cookie)).status, 400);
  assert.equal((await post('/api/password', { current: temporaryPassword, password: 'UpdatedPass789!' }, temporaryLogin.cookie)).status, 200);
  assert.equal((await post('/api/login', { mobile: '9222222222', password: secondPassword })).status, 401);
  assert.equal((await post('/api/login', { mobile: '9222222222', password: temporaryPassword })).status, 401);
  const updatedLogin = await post('/api/login', { mobile: '9222222222', password: 'UpdatedPass789!' });
  assert.equal(updatedLogin.status, 200);
  assert.equal((await request('/api/me', { cookie: updatedLogin.cookie })).result.must_change_password, false);
  assert.equal((await post('/api/password', { current: 'a-secure-admin-password', password: '13579246' }, admin)).status, 400);
  assert.equal((await post('/api/password', { current: 'a-secure-admin-password', password: 'another-secure-admin-pass' }, admin)).status, 200);
  assert.equal((await post('/api/admin/login', { mobile: '9000000000', password: 'a-secure-admin-password' })).status, 401);
  assert.equal((await post('/api/admin/login', { mobile: '9000000000', password: 'another-secure-admin-pass' })).status, 200);
});
