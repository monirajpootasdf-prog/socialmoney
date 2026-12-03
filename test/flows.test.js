'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMemoryStore, normalizeMongoUri } = require('../database');
const { createApp } = require('../server');

test('normalizes quoted MongoDB URIs and special characters in credentials', () => {
  assert.equal(
    normalizeMongoUri(' "mongodb+srv://app:pass@word%more@cluster.example.net/worknest?retryWrites=true" '),
    'mongodb+srv://app:pass%40word%25more@cluster.example.net/worknest?retryWrites=true'
  );
  assert.equal(
    normalizeMongoUri('mongodb+srv://app:pass%40word@cluster.example.net/worknest'),
    'mongodb+srv://app:pass%40word@cluster.example.net/worknest'
  );
});

test('requires an Atlas connection string instead of falling back to local storage', async () => {
  const { createMongoStore } = require('../database');
  await assert.rejects(createMongoStore(''), /MONGODB_URI is required/);
});

test('registration, task review, withdrawal, renewal and webinar flows', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worknest-test-'));
  const { app, db } = await createApp({ uploadDir: dir, db: createMemoryStore(), adminMobile: '9000000000', adminPassword: 'a-secure-admin-password' });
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
    return {
      status: response.status, result, cookie: response.headers.get('set-cookie')?.split(';')[0],
      setCookie: response.headers.get('set-cookie'), cacheControl: response.headers.get('cache-control')
    };
  }
  const post = (url, body, cookie) => request(url, { method: 'POST', body, cookie });
  const configResponse = await request('/api/config');
  assert.equal(configResponse.result.whatsapp, '916269065434');
  assert.equal(configResponse.cacheControl, 'no-store');
  const adminPage = await fetch(base + '/admin');
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /Admin Login/);
  const homePage = await fetch(base + '/');
  assert.equal(homePage.status, 200);
  const homeHtml = await homePage.text();
  assert.match(homeHtml, /class="app-loading"/);
  assert.match(homeHtml, /id="forgot-password-button"/);
  assert.match(homeHtml, /id="password-reset-request-form"/);
  assert.doesNotMatch(homeHtml, /Admin Login|href="\/admin"/);
  assert.equal((await post('/api/login', { mobile: '9000000000', password: 'a-secure-admin-password' })).status, 401);
  const adminLogin = await post('/api/admin/login', { mobile: '9000000000', password: 'a-secure-admin-password' });
  const admin = adminLogin.cookie;
  assert.ok(admin);
  assert.match(adminLogin.setCookie, /Max-Age=315360000/i);
  assert.equal((await db.findOne('sessions', { user_id: 1 })).expires, undefined);
  await db.updateOne('sessions', { user_id: 1 }, { $set: { expires: new Date(Date.now() + 86400000).toISOString() } });
  const refreshedSession = await request('/api/me', { cookie: admin });
  assert.equal(refreshedSession.status, 200);
  assert.match(refreshedSession.setCookie, /Max-Age=315360000/i);
  assert.ok(Date.parse((await db.findOne('sessions', { user_id: 1 })).expires) > Date.now() + 9 * 365 * 86400000);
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
  const firstLogin = await post('/api/login', { mobile: '9111111111', password: firstPassword });
  const first = firstLogin.cookie;
  assert.equal(firstLogin.status, 200);
  const workerAdminPage = await fetch(base + '/admin', { headers: { cookie: first } });
  assert.match(await workerAdminPage.text(), /Admin Login/);
  const firstMeResponse = await request('/api/me', { cookie: first });
  assert.equal(firstMeResponse.status, 200);
  const firstMe = firstMeResponse.result;
  const key2 = (await post('/api/admin/keys', { kind: 'registration', plan: 1999 }, admin)).result;
  const secondPassword = 'SecondPass456!';
  assert.equal((await post('/api/register', { mobile: '9222222222', name: 'Second', key: key2.key, password: secondPassword, referral: firstMe.referral_code })).status, 200);
  const referrerMe = await request('/api/me', { cookie: first });
  assert.equal(referrerMe.result.balance, 100);
  const second = (await post('/api/login', { mobile: '9222222222', password: secondPassword })).cookie;
  const secondMe = (await request('/api/me', { cookie: second })).result;
  const referralRows = (await request('/api/worker', { cookie: first })).result.referrals;
  assert.equal(referralRows[0].name, 'Second');
  assert.equal(referralRows[0].created_at !== undefined, true);
  assert.equal(referralRows[0].active, false);
  const advertiserKey = (await post('/api/admin/keys', { kind: 'advertiser' }, admin)).result.key;
  assert.ok(advertiserKey);
  assert.equal((await post('/api/advertiser/register', {
    business_name: 'Example Business', email: 'ads@example.com', phone: '9333333333',
    adv_key: advertiserKey, password: 'AdvertiserPass123!'
  })).status, 200);
  assert.equal((await post('/api/advertiser/register', {
    business_name: 'Another Business', email: 'other@example.com', phone: '9444444444',
    adv_key: advertiserKey, password: 'AdvertiserPass123!'
  })).status, 400);
  const advertiserLogin = await post('/api/advertiser/login', { email: 'ads@example.com', password: 'AdvertiserPass123!' });
  assert.equal(advertiserLogin.status, 200);
  const advertiser = advertiserLogin.cookie;
  assert.equal((await request('/api/me', { cookie: advertiser })).result.role, 'advertiser');
  const invalidCampaign = await post('/api/advertiser/campaigns', { headline: 'Offer', message: 'Details', link: 'javascript:alert(1)' }, advertiser);
  assert.equal(invalidCampaign.status, 400);
  const adRequest = await post('/api/advertiser/campaigns', { headline: 'Example offer', message: 'A short offer for customers.', link: 'https://example.com/offer' }, advertiser);
  assert.equal(adRequest.status, 200);
  const pendingCampaign = (await request('/api/admin', { cookie: admin })).result.campaigns[0];
  assert.equal(pendingCampaign.price, 199);
  assert.equal(pendingCampaign.status, 'pending');
  assert.equal((await post(`/api/admin/campaigns/${pendingCampaign.id}/status`, { status: 'active' }, admin)).status, 200);
  const availableAd = (await request('/api/worker', { cookie: second })).result.campaigns[0];
  assert.equal(availableAd.headline, 'Example offer');
  assert.equal((await post(`/api/ads/${availableAd.id}/view`, {}, second)).status, 200);
  assert.equal((await request('/api/worker', { cookie: first })).result.referrals[0].active, true);
  const keyHistory = (await request('/api/admin', { cookie: admin })).result.keys;
  assert.equal(keyHistory.find(item => item.kind === 'advertiser').used_at !== null, true);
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
  await db.updateOne('users', { mobile: '9111111111' }, { $set: { balance: 1000 } });
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 0);
  const withdrawal = (await request('/api/admin', { cookie: admin })).result.withdrawals[0];
  assert.equal((await post(`/api/admin/withdrawals/${withdrawal.id}`, { status: 'rejected' }, admin)).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 1000);
  assert.equal((await post(`/api/admin/withdrawals/${withdrawal.id}`, { status: 'rejected' }, admin)).status, 400);
  await db.updateOne('users', { mobile: '9111111111' }, { $set: { last_activity: new Date(Date.now() - 11 * 86400000).toISOString() } });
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
  await db.updateOne('users', { mobile: '9222222222' }, { $set: { last_activity: new Date(Date.now() - 11 * 86400000).toISOString() } });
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
  assert.equal((await post('/api/password-reset-requests', { mobile: '123' })).status, 400);
  const unknownResetRequest = await post('/api/password-reset-requests', { mobile: '9333333333' });
  const knownResetRequest = await post('/api/password-reset-requests', { mobile: '9222222222' });
  assert.equal(unknownResetRequest.status, 200);
  assert.equal(knownResetRequest.result.message, unknownResetRequest.result.message);
  assert.equal((await post('/api/password-reset-requests', { mobile: '9222222222' })).status, 200);
  let resetRequests = (await request('/api/admin', { cookie: admin })).result.passwordResetRequests;
  assert.equal(resetRequests.length, 1);
  assert.equal(resetRequests[0].status, 'pending');
  await db.updateOne('password_reset_requests', { id: resetRequests[0].id }, { $set: { name: '=HYPERLINK("https://example.com")' } });
  const unauthorizedCsv = await fetch(base + '/api/admin/password-reset-requests.csv');
  assert.equal(unauthorizedCsv.status, 401);
  const pendingCsvResponse = await fetch(base + '/api/admin/password-reset-requests.csv', { headers: { cookie: admin } });
  assert.equal(pendingCsvResponse.status, 200);
  assert.match(pendingCsvResponse.headers.get('content-disposition'), /password-reset-requests\.csv/);
  let resetCsv = await pendingCsvResponse.text();
  assert.ok(resetCsv.includes(`"'=HYPERLINK(""https://example.com"")"`));
  assert.ok(resetCsv.includes('9222222222'));
  const reset = await post(`/api/admin/users/${secondMe.id}/reset-password`, {}, admin);
  assert.equal(reset.status, 200);
  resetRequests = (await request('/api/admin', { cookie: admin })).result.passwordResetRequests;
  assert.equal(resetRequests[0].status, 'completed');
  const completedCsvResponse = await fetch(base + '/api/admin/password-reset-requests.csv', { headers: { cookie: admin } });
  assert.equal(completedCsvResponse.status, 200);
  resetCsv = await completedCsvResponse.text();
  const temporaryPassword = reset.result.temporaryPassword;
  assert.equal(resetCsv.includes(temporaryPassword), false);
  assert.match(temporaryPassword, /[A-Z]/);
  assert.match(temporaryPassword, /[a-z]/);
  assert.match(temporaryPassword, /\d/);
  assert.match(temporaryPassword, /[^A-Za-z0-9\s]/);
  assert.notEqual((await db.findOne('users', { id: secondMe.id })).password, temporaryPassword);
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
  const logoutLogin = await post('/api/admin/login', { mobile: '9000000000', password: 'another-secure-admin-pass' });
  assert.equal((await post('/api/logout', {}, logoutLogin.cookie)).status, 200);
  assert.equal((await request('/api/me', { cookie: logoutLogin.cookie })).status, 401);
});
