'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMemoryStore, normalizeMongoUri } = require('../database');
const { createApp, chatAnswer } = require('../server');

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

test('chat answers website questions by intent', () => {
  const cases = [
    ['49999 wala plan kitna daily task aur earning hai?', /20 tasks/, /₹1,000\/day/],
    ['999 plan me kitna milega?', /2 tasks/, /₹20\/day/],
    ['withdrawal kaise milega?', /₹1,000/, /Wallet/],
    ['Payout kitne din mein milta hai?', /2 working days/],
    ['Joining fee kis cheez ke liye hai?', /PDF guide/, /online training class/, /Task rewards.*alag/],
    ['mera withdrawal kab aaye ga?', /Withdrawal history/, /Pending/],
    ['referral income kitni hai?', /5%/, /0\.5%/],
    ['task kaise submit kare?', /screenshot|Daily tasks|daily tasks/, /admin submission approve|approved/],
    ['rejected task dobara submit ho sakta hai?', /resubmit nahi|Reject/, /resubmit/],
    ['password bhool gaya?', /Forgot password/, /OTP/],
    ['Registration key kaise milegi aur plan ke liye key kahan se lenge?', /Contact for Plan/, /WhatsApp/, /thodi der/],
    ['to inke kaise lu ?', /Contact for Plan/, /WhatsApp/, /payment/, /thodi der/],
    ['account inactive kaise hota hai?', /10 consecutive/, /30%/],
    ['30% renewal kya deactivation fee hai?', /renewal charge/, /alag deactivation penalty nahi/],
    ['webinar ka link kab milega?', /₹99/, /Admin approval/],
    ['advertisement ke liye kya karna hai?', /₹199/, /24 hours/],
    ['balance kahan dikhega?', /available balance|balance/, /Wallet/]
  ];
  for (const [question, ...patterns] of cases) {
    const answer = chatAnswer(question);
    for (const pattern of patterns) assert.match(answer, pattern);
  }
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
  assert.equal((await request('/api/config')).result.withdrawalWorkingDays, 2);
  const post = (url, body, cookie) => request(url, { method: 'POST', body, cookie });
  const configResponse = await request('/api/config');
  assert.equal(configResponse.result.whatsapp, '916269065434');
  assert.equal(configResponse.result.coinPrice, 21);
  assert.equal(configResponse.cacheControl, 'no-store');
  const adminPage = await fetch(base + '/admin');
  assert.equal(adminPage.status, 200);
  const adminLoginHtml = await adminPage.text();
  assert.match(adminLoginHtml, /Admin Login/);
  assert.doesNotMatch(adminLoginHtml, /Authenticator code/);
  const homePage = await fetch(base + '/');
  assert.equal(homePage.status, 200);
  const homeHtml = await homePage.text();
  assert.match(homeHtml, /class="app-loading"/);
  assert.match(homeHtml, /data-open="coins"/);
  assert.match(homeHtml, /id="forgot-password-button"/);
  assert.match(homeHtml, /id="password-reset-request-form"/);
  assert.doesNotMatch(homeHtml, /Admin Login|href="\/admin"/);
  assert.doesNotMatch(homeHtml, /id="job-opportunities"|href="\/about"/);
  const publicAppResponse = await fetch(base + '/app.js');
  assert.equal(publicAppResponse.status, 200);
  const publicAppScript = await publicAppResponse.text();
  assert.match(publicAppScript, /Copy link/);
  assert.match(publicAppScript, /Share link/);
  assert.match(publicAppScript, /URLSearchParams/);
  assert.equal((await request('/api/jobs')).result.jobs.length, 0);
  assert.equal((await post('/api/login', { mobile: '9000000000', password: 'a-secure-admin-password' })).status, 401);
  const adminLogin = await post('/api/admin/login', { mobile: '9000000000', password: 'a-secure-admin-password' });
  const admin = adminLogin.cookie;
  assert.ok(admin);
  const chatStart = await post('/api/chat/start', { name: 'Test Visitor' });
  assert.equal(chatStart.status, 200);
  assert.ok(chatStart.result.chatId);
  const unauthenticatedMessages = await request(`/api/chat/${chatStart.result.chatId}/messages`);
  assert.equal(unauthenticatedMessages.status, 200);
  const chatMessage = await post(`/api/chat/${chatStart.result.chatId}/messages`, { message: 'How do withdrawals work?' });
  assert.equal(chatMessage.status, 200);
  assert.match(chatMessage.result.reply, /withdrawal|₹1,000/i);
  const hindiChatMessage = await post(`/api/chat/${chatStart.result.chatId}/messages`, { message: 'Plan kitna hai aur price kya hai?' });
  assert.equal(hindiChatMessage.status, 200);
  assert.match(hindiChatMessage.result.reply, /₹999/);
  const plan999ChatMessage = await post(`/api/chat/${chatStart.result.chatId}/messages`, { message: '999 wale me kitni earning hogi?' });
  assert.equal(plan999ChatMessage.status, 200);
  assert.match(plan999ChatMessage.result.reply, /daily 2 tasks/);
  assert.match(plan999ChatMessage.result.reply, /₹20\/day/);
  const plan49999ChatMessage = await post(`/api/chat/${chatStart.result.chatId}/messages`, { message: '49999 wale me kitni earning hogi?' });
  assert.equal(plan49999ChatMessage.status, 200);
  assert.match(plan49999ChatMessage.result.reply, /daily 20 tasks/);
  assert.match(plan49999ChatMessage.result.reply, /₹1,000\/day/);
  const referralChatMessage = await post(`/api/chat/${chatStart.result.chatId}/messages`, { message: 'Referral se 0.5 percent milega?' });
  assert.equal(referralChatMessage.status, 200);
  assert.match(referralChatMessage.result.reply, /0\.5%/);
  const unknownChatMessage = await post(`/api/chat/${chatStart.result.chatId}/messages`, { message: 'Mujhe is app ke baare me kuch samajh nahi aa raha.' });
  assert.equal(unknownChatMessage.status, 200);
  assert.match(unknownChatMessage.result.reply, /plans, registration|kis information/i);
  assert.equal((await post(`/api/admin/chats/${chatStart.result.chatId}/reply`, { message: 'Our support team will help you.' }, admin)).status, 200);
  const chatData = (await request('/api/admin', { cookie: admin })).result.chats;
  assert.equal(chatData[0].messages.some(message => message.sender === 'admin'), true);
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
  assert.equal((await post('/api/admin/jobs', {
    title: 'Social Media Assistant', description: 'Prepare weekly campaign posts.', plan: 999,
    pay_amount: 999, payment_timing: 'monthly'
  })).status, 401);
  assert.equal((await post('/api/admin/jobs', {
    title: 'Social Media Assistant', description: 'Prepare weekly campaign posts.', plan: 999,
    pay_amount: 999, payment_timing: 'daily'
  }, admin)).status, 400);
  const monthlyJob = await post('/api/admin/jobs', {
    title: 'Social Media Assistant', description: 'Prepare weekly campaign posts.', plan: 999,
    pay_amount: 999, payment_timing: 'monthly'
  }, admin);
  assert.equal(monthlyJob.status, 201);
  const completionJob = await post('/api/admin/jobs', {
    title: 'Caption Writing', description: 'Write captions for a small campaign.', plan: 1999,
    pay_amount: 1500, payment_timing: 'completion'
  }, admin);
  assert.equal(completionJob.status, 201);
  const publicJobs = await request('/api/jobs');
  assert.equal(publicJobs.result.jobs.length, 2);
  assert.equal(publicJobs.result.jobs.some(job => Object.hasOwn(job, 'status')), false);
  const firstJobs = (await request('/api/worker', { cookie: first })).result.jobs;
  assert.equal(firstJobs.length, 1);
  assert.equal(firstJobs[0].plan, 999);
  assert.equal(firstJobs[0].pay_amount, 999);
  assert.equal(firstJobs[0].payment_timing, 'monthly');
  const secondJobs = (await request('/api/worker', { cookie: second })).result.jobs;
  assert.equal(secondJobs.length, 1);
  assert.equal(secondJobs[0].payment_timing, 'completion');
  assert.equal((await post(`/api/jobs/${monthlyJob.result.jobId}/apply`, {}, second)).status, 403);
  const monthlyApplication = await post(`/api/jobs/${monthlyJob.result.jobId}/apply`, {}, first);
  assert.equal(monthlyApplication.status, 201);
  assert.equal((await post(`/api/jobs/${monthlyJob.result.jobId}/apply`, {}, first)).status, 409);
  const completionApplication = await post(`/api/jobs/${completionJob.result.jobId}/apply`, {}, second);
  assert.equal(completionApplication.status, 201);
  assert.equal((await post(`/api/admin/job-applications/${monthlyApplication.result.applicationId}/status`, { status: 'reviewing' }, admin)).status, 200);
  assert.equal((await post(`/api/admin/job-applications/${monthlyApplication.result.applicationId}/status`, { status: 'selected' }, admin)).status, 200);
  const jobsAdminData = (await request('/api/admin', { cookie: admin })).result;
  const adminApplication = jobsAdminData.jobApplications.find(item => item.id === monthlyApplication.result.applicationId);
  assert.equal(adminApplication.name, 'First');
  assert.equal(adminApplication.mobile, '9111111111');
  assert.equal(adminApplication.status, 'selected');
  assert.equal((await post(`/api/admin/jobs/${monthlyJob.result.jobId}/status`, { status: 'closed' }, admin)).status, 200);
  assert.equal((await request('/api/jobs')).result.jobs.length, 1);
  assert.equal((await request('/api/worker', { cookie: first })).result.jobs[0].application.status, 'selected');
  assert.equal((await post(`/api/admin/jobs/${monthlyJob.result.jobId}/status`, { status: 'open' }, admin)).status, 200);
  const editedJob = await request(`/api/admin/jobs/${monthlyJob.result.jobId}`, {
    method: 'PUT', body: {
      title: 'Updated social assistant', description: 'Revised campaign duties.', plan: 999,
      pay_amount: 1200, payment_timing: 'completion'
    }, cookie: admin
  });
  assert.equal(editedJob.status, 200);
  const editedMemberJob = (await request('/api/worker', { cookie: first })).result.jobs[0];
  assert.equal(editedMemberJob.pay_amount, 999);
  assert.equal(editedMemberJob.payment_timing, 'monthly');
  const updatedPublicJob = (await request('/api/jobs')).result.jobs.find(job => job.id === monthlyJob.result.jobId);
  assert.equal(updatedPublicJob.pay_amount, 1200);
  assert.equal(updatedPublicJob.payment_timing, 'completion');
  assert.equal((await post(`/api/admin/job-applications/${monthlyApplication.result.applicationId}/status`, { status: 'invalid' }, admin)).status, 400);
  const coinKeyBatch = await post('/api/admin/coin-keys', { coins: 5, count: 2 }, admin);
  assert.equal(coinKeyBatch.status, 200);
  assert.equal(coinKeyBatch.result.amount, 210);
  assert.equal(new Set(coinKeyBatch.result.keys.map(item => item.key)).size, 2);
  assert.equal((await post('/api/admin/coin-keys', { coins: 0, count: 1 }, admin)).status, 400);
  const coinKey = coinKeyBatch.result.keys[0].key;
  assert.equal((await post('/api/coins/redeem-key', { key: coinKey })).status, 401);
  assert.equal((await post('/api/admin/coin-price', { price: 0 }, admin)).status, 400);
  assert.equal((await post('/api/admin/coin-price', { price: 30 })).status, 401);
  const updatedCoinPrice = await post('/api/admin/coin-price', { price: 30 }, admin);
  assert.equal(updatedCoinPrice.status, 200);
  assert.equal(updatedCoinPrice.result.price, 30);
  assert.equal(updatedCoinPrice.result.dailyChange, 9);
  assert.equal(updatedCoinPrice.result.dailyChangePercent, 42.86);
  assert.equal((await request('/api/config')).result.coinPrice, 30);
  assert.equal((await request('/api/worker', { cookie: first })).result.coins.balance, 0);
  assert.equal((await post('/api/coins/redeem-key', { key: coinKey }, first)).result.balance, 5);
  assert.equal((await post('/api/coins/redeem-key', { key: coinKey }, first)).status, 400);
  assert.equal((await request('/api/worker', { cookie: first })).result.coins.transactions[0].amount, 105);
  await db.updateOne('users', { id: secondMe.id }, { $set: { balance: 200 } });
  const coinConversion = await post('/api/coins/convert', { coins: 5 }, second);
  assert.equal(coinConversion.status, 200);
  assert.equal(coinConversion.result.balance, 5);
  assert.equal(coinConversion.result.walletBalance, 50);
  assert.equal((await post('/api/coins/convert', { coins: 5 }, second)).status, 400);
  await db.updateOne('users', { id: secondMe.id }, { $set: { balance: 0 } });
  assert.equal((await post('/api/coins/sell', { coins: 6 }, first)).status, 400);
  const coinSale = await post('/api/coins/sell', { coins: 3 }, first);
  assert.equal(coinSale.status, 200);
  assert.equal(coinSale.result.balance, 2);
  assert.equal(coinSale.result.walletBalance, 190);
  assert.equal(coinSale.result.proceeds, 90);
  const loweredCoinPrice = await post('/api/admin/coin-price', { price: 15 }, admin);
  assert.equal(loweredCoinPrice.result.price, 15);
  assert.equal(loweredCoinPrice.result.dailyChange, -6);
  assert.equal(loweredCoinPrice.result.dailyChangePercent, -28.57);
  assert.equal((await request('/api/config')).result.coinPrice, 15);
  const removedGameStart = await fetch(`${base}/api/coins/game/start`, { method: 'POST', headers: { origin: base, cookie: first, 'content-type': 'application/json' }, body: '{}' });
  const removedGameAnswer = await fetch(`${base}/api/coins/game/token/answer`, { method: 'POST', headers: { origin: base, cookie: first, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(removedGameStart.status, 404);
  assert.equal(removedGameAnswer.status, 404);
  const coinAdminData = (await request('/api/admin', { cookie: admin })).result;
  assert.equal(coinAdminData.coinKeys.filter(item => item.used_at).length, 1);
  assert.equal(coinAdminData.coinTransactions.length, 3);
  assert.equal(coinAdminData.users.find(item => item.id === firstMe.id).coin_balance, 2);
  const referralRows = (await request('/api/worker', { cookie: first })).result.referrals;
  assert.equal(referralRows[0].name, 'Second');
  assert.equal(referralRows[0].created_at !== undefined, true);
  assert.equal(referralRows[0].active, false);
  assert.equal((await post('/api/admin/keys', { kind: 'advertiser' }, admin)).status, 400);
  assert.equal((await post('/api/admin/advertiser-registration-keys', { amount: 0 }, admin)).status, 400);
  const advertiserRegistrationKey = await post('/api/admin/advertiser-registration-keys', { amount: 499 }, admin);
  assert.equal(advertiserRegistrationKey.status, 201);
  assert.equal(advertiserRegistrationKey.result.amount, 499);
  const advertiserRegistration = await post('/api/advertiser/register', {
    business_name: 'Example Business', email: 'ads@example.com', phone: '9333333333',
    password: 'AdvertiserPass123!', key: advertiserRegistrationKey.result.key
  });
  assert.equal(advertiserRegistration.status, 200);
  assert.match(advertiserRegistration.result.message, /verified one-time key/);
  assert.equal((await post('/api/advertiser/register', {
    business_name: 'Another Business', email: 'ads@example.com', phone: '9444444444',
    password: 'AdvertiserPass123!', key: 'any-key'
  })).status, 409);
  assert.equal((await post('/api/advertiser/register', {
    business_name: 'Another Business', email: 'other-ads@example.com', phone: '9444444444',
    password: 'AdvertiserPass123!', key: advertiserRegistrationKey.result.key
  })).status, 400);
  const advertiserRegistrationHistory = (await request('/api/admin', { cookie: admin })).result.advertiserRegistrationKeys;
  assert.equal(advertiserRegistrationHistory[0].amount, 499);
  assert.equal(advertiserRegistrationHistory[0].email, 'ads@example.com');
  assert.ok(advertiserRegistrationHistory[0].used_at);
  const advertiserLogin = await post('/api/advertiser/login', { email: 'ads@example.com', password: 'AdvertiserPass123!' });
  assert.equal(advertiserLogin.status, 200);
  const advertiser = advertiserLogin.cookie;
  assert.equal((await request('/api/me', { cookie: advertiser })).result.role, 'advertiser');
  assert.equal((await post('/api/coins/redeem-key', { key: coinKeyBatch.result.keys[1].key }, advertiser)).status, 403);
  assert.equal((await request('/api/advertiser/campaigns', { cookie: advertiser })).result.balance, 0);
  assert.equal((await post('/api/admin/advertiser-balance-keys', { amount: 0, count: 1 }, admin)).status, 400);
  const advertiserBalanceKey = await post('/api/admin/advertiser-balance-keys', { amount: 500, count: 1 }, admin);
  assert.equal(advertiserBalanceKey.status, 201);
  assert.equal((await post('/api/advertiser/redeem-balance-key', { key: advertiserBalanceKey.result.keys[0].key }, first)).status, 403);
  assert.equal((await post('/api/advertiser/redeem-balance-key', { key: 'invalid' }, advertiser)).status, 400);
  const invalidCampaign = await post('/api/advertiser/campaigns', { headline: 'Offer', message: 'Details', link: 'javascript:alert(1)' }, advertiser);
  assert.equal(invalidCampaign.status, 400);
  const adRequest = await post('/api/advertiser/campaigns', { headline: 'Example offer', message: 'A short offer for customers.', link: 'https://example.com/offer' }, advertiser);
  assert.equal(adRequest.status, 200);
  const pendingCampaign = (await request('/api/admin', { cookie: admin })).result.campaigns[0];
  assert.equal(pendingCampaign.price, 199);
  assert.equal(pendingCampaign.status, 'pending');
  assert.equal((await post(`/api/admin/campaigns/${pendingCampaign.id}/status`, { status: 'active' }, admin)).status, 400);
  assert.equal((await request('/api/advertiser/campaigns', { cookie: advertiser })).result.balance, 0);
  assert.equal((await post('/api/advertiser/topups', { amount: 198 }, advertiser)).status, 410);
  const balanceKeyRedemption = await post('/api/advertiser/redeem-balance-key', {
    key: advertiserBalanceKey.result.keys[0].key
  }, advertiser);
  assert.equal(balanceKeyRedemption.status, 200);
  assert.equal(balanceKeyRedemption.result.amount, 500);
  assert.equal(balanceKeyRedemption.result.balance, 500);
  assert.equal((await post('/api/advertiser/redeem-balance-key', {
    key: advertiserBalanceKey.result.keys[0].key
  }, advertiser)).status, 400);
  const advertiserBalanceKeyHistory = (await request('/api/admin', { cookie: admin })).result.advertiserBalanceKeys;
  assert.equal(advertiserBalanceKeyHistory[0].email, 'ads@example.com');
  assert.ok(advertiserBalanceKeyHistory[0].used_at);
  const credited = await request('/api/advertiser/campaigns', { cookie: advertiser });
  assert.equal(credited.result.balance, 500);
  assert.equal(credited.result.transactions[0].status, 'approved');
  assert.equal((await post(`/api/admin/campaigns/${pendingCampaign.id}/status`, { status: 'active' }, admin)).status, 200);
  const charged = await request('/api/advertiser/campaigns', { cookie: advertiser });
  assert.equal(charged.result.balance, 301);
  assert.equal(charged.result.transactions[0].type, 'ad-charge');
  const availableAd = (await request('/api/worker', { cookie: second })).result.campaigns[0];
  assert.equal(availableAd.headline, 'Example offer');
  assert.equal((await post(`/api/ads/${availableAd.id}/view`, {}, second)).status, 200);
  assert.equal((await request('/api/worker', { cookie: first })).result.referrals[0].active, true);
  const keyHistory = (await request('/api/admin', { cookie: admin })).result.keys;
  assert.equal(keyHistory.some(item => item.kind === 'advertiser'), false);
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
  assert.equal(await screenshotPreview.text(), 'image');
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal((await post(`/api/admin/submissions/${submission.id}`, { status: 'approved' }, admin)).status, 200);
  assert.equal((await post(`/api/admin/submissions/${submission.id}`, { status: 'approved' }, admin)).status, 400);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 200);
  assert.equal((await request('/api/admin', { cookie: admin })).result.summary.task_rewards_today, 10);
  assert.equal((await post('/api/withdrawals', { amount: 999, method: 'UPI', details: 'id@upi' }, first)).status, 400);
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 400);
  await db.updateOne('users', { mobile: '9111111111' }, { $set: { balance: 1000 } });
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 200);
  assert.equal((await request('/api/me', { cookie: first })).result.balance, 0);
  const withdrawal = (await request('/api/admin', { cookie: admin })).result.withdrawals[0];
  const dismissedIssue = await post(`/api/withdrawals/${withdrawal.id}/complaint`, { message: 'I need help understanding this payout status.' }, first);
  assert.equal(dismissedIssue.status, 201);
  assert.equal((await post(`/api/admin/withdrawal-complaints/${dismissedIssue.result.complaintId}`, { status: 'dismissed' }, admin)).status, 200);
  assert.equal((await request('/api/config')).result.payoutNotice, false);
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
  const updatedSettings = (await request('/api/admin', { cookie: admin })).result.siteSettings;
  updatedSettings.founderName = 'Verified Founder';
  updatedSettings.legalEntity = 'Example Legal Entity';
  updatedSettings.email = 'support@example.com';
  updatedSettings.faqPayout = 'Approved withdrawal requests are processed within 7 working days.';
  updatedSettings.socialInstagram = 'https://instagram.com/example';
  updatedSettings.trainingGuideUrl = 'https://cdn.example.com/guide.pdf';
  updatedSettings.trainingClassUrl = 'https://classes.example.com/session';
  assert.equal((await post('/api/admin/site-settings', updatedSettings)).status, 401);
  assert.equal((await post('/api/admin/site-settings', null, admin)).status, 400);
  assert.equal((await post('/api/admin/site-settings', { ...updatedSettings, socialInstagram: 'javascript:alert(1)' }, admin)).status, 400);
  assert.equal((await post('/api/admin/site-settings', { ...updatedSettings, socialInstagram: 'https://instagram.example/profile' }, admin)).status, 400);
  assert.equal((await post('/api/admin/site-settings', updatedSettings, admin)).status, 200);
  assert.equal((await request('/api/config')).result.coinPrice, 15);
  const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() - 86400000));
  const coinPriceHistory = await db.find('coin_price_history');
  for (const entry of coinPriceHistory) {
    await db.updateOne('coin_price_history', { id: entry.id }, { $set: { date: yesterday } });
  }
  const nextDayCoinPrice = await post('/api/admin/coin-price', { price: 16 }, admin);
  assert.equal(nextDayCoinPrice.result.dailyChange, 1);
  assert.equal(nextDayCoinPrice.result.dailyChangePercent, 6.67);
  const publicSiteResponse = await request('/api/public/site');
  assert.equal(publicSiteResponse.result.settings.founderName, 'Verified Founder');
  assert.equal(publicSiteResponse.result.settings.officeAddress, '13 Stamford Road, Singapore 178905');
  assert.equal(publicSiteResponse.result.settings.trainingGuideUrl, undefined);
  assert.equal(publicSiteResponse.result.settings.updated_by, undefined);
  assert.match(publicSiteResponse.result.faqs[1].answer, /2 working days/);
  assert.match(publicSiteResponse.result.faqs[3].answer, /PDF guide/);
  const workerTraining = (await request('/api/worker', { cookie: first })).result.training;
  assert.equal(workerTraining.guideUrl, 'https://cdn.example.com/guide.pdf');
  assert.equal(workerTraining.classUrl, 'https://classes.example.com/session');
  for (const route of ['/privacy-policy', '/terms', '/refund-policy', '/faq', '/reviews', '/payouts']) {
    const page = await fetch(base + route);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /site-page\.js/);
  }
  const publicHomePage = await fetch(base);
  assert.doesNotMatch(await publicHomePage.text(), /grievance-officer|Grievance Officer/);
  assert.equal((await fetch(base + '/grievance-officer')).status, 404);
  await db.updateOne('users', { id: firstMe.id }, { $set: { balance: 1000 } });
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 200);
  const payoutRequest = (await db.find('withdrawals', { user_id: firstMe.id, status: 'pending' }, { sort: { id: -1 } }))[0];
  const issueReport = await post(`/api/withdrawals/${payoutRequest.id}/complaint`, { message: 'My withdrawal is still pending and I need an update.' }, first);
  assert.equal(issueReport.status, 201);
  assert.equal((await post(`/api/withdrawals/${payoutRequest.id}/complaint`, { message: 'Another report for the same payout.' }, first)).status, 409);
  assert.equal((await post(`/api/withdrawals/${payoutRequest.id}/complaint`, { message: 'I do not own this payout.' }, second)).status, 404);
  assert.equal((await post(`/api/admin/withdrawal-complaints/${issueReport.result.complaintId}`, { status: 'verified' }, first)).status, 403);
  assert.equal((await request('/api/config')).result.payoutNotice, false);
  assert.equal((await request('/api/public/site')).result.payoutNotice, false);
  let issueInWorkerData = (await request('/api/worker', { cookie: first })).result.withdrawals.find(item => item.id === payoutRequest.id);
  assert.equal(issueInWorkerData.complaint.status, 'pending');
  const adminIssue = (await request('/api/admin', { cookie: admin })).result.withdrawalComplaints[0];
  assert.equal(adminIssue.message, 'My withdrawal is still pending and I need an update.');
  assert.equal((await post(`/api/admin/withdrawal-complaints/${issueReport.result.complaintId}`, { status: 'invalid' }, admin)).status, 400);
  assert.equal((await post(`/api/admin/withdrawal-complaints/${issueReport.result.complaintId}`, { status: 'verified' }, admin)).status, 200);
  assert.equal((await request('/api/config')).result.payoutNotice, true);
  const publicIssueNotice = (await request('/api/public/site')).result;
  assert.equal(publicIssueNotice.payoutNotice, true);
  assert.equal(Object.hasOwn(publicIssueNotice, 'withdrawalComplaints'), false);
  assert.equal((await post(`/api/admin/withdrawal-complaints/${issueReport.result.complaintId}`, { status: 'verified' }, admin)).status, 409);
  issueInWorkerData = (await request('/api/worker', { cookie: first })).result.withdrawals.find(item => item.id === payoutRequest.id);
  assert.equal(issueInWorkerData.complaint.status, 'verified');
  assert.equal((await post(`/api/admin/withdrawal-complaints/${issueReport.result.complaintId}`, { status: 'resolved' }, admin)).status, 200);
  assert.equal((await request('/api/config')).result.payoutNotice, false);
  assert.equal((await post(`/api/admin/withdrawals/${payoutRequest.id}`, { status: 'paid' }, admin)).status, 400);
  assert.equal((await post(`/api/admin/withdrawals/${payoutRequest.id}`, { status: 'paid', transaction_id: 'UTR1234567890' }, admin)).status, 200);
  assert.equal((await post(`/api/admin/withdrawals/${payoutRequest.id}`, { status: 'paid', transaction_id: 'UTR1234567890' }, admin)).status, 400);
  const workerAfterPayout = (await request('/api/worker', { cookie: first })).result;
  assert.equal(workerAfterPayout.withdrawals.find(item => item.id === payoutRequest.id).review_pending, true);
  assert.equal((await post('/api/reviews', { withdrawal_id: payoutRequest.id, rating: 5, comment: 'Payment arrived.' }, first)).status, 200);
  assert.equal((await post('/api/reviews', { withdrawal_id: payoutRequest.id, rating: 5, comment: 'Duplicate review.' }, first)).status, 409);
  let publicReview = (await request('/api/public/site')).result.reviews[0];
  assert.equal(publicReview.comment, 'Payment arrived.');
  assert.equal((await post(`/api/reviews/${publicReview.id}/edit`, { rating: 4, comment: 'Customer edited this review.' }, first)).status, 200);
  assert.equal((await request('/api/public/site')).result.reviews[0].comment, 'Customer edited this review.');
  assert.equal((await post(`/api/admin/customer-reviews/${publicReview.id}/edit`, { rating: 5, comment: 'Admin edited this review.' }, admin)).status, 200);
  assert.equal((await request('/api/public/site')).result.reviews[0].comment, 'Admin edited this review.');
  assert.equal((await post(`/api/reviews/${publicReview.id}/delete`, {}, first)).status, 200);
  assert.equal((await request('/api/public/site')).result.reviews.length, 0);
  assert.equal((await post('/api/reviews', { withdrawal_id: payoutRequest.id, rating: 5, comment: 'Re-submitted review.' }, first)).status, 200);
  publicReview = (await request('/api/public/site')).result.reviews[0];
  assert.equal(publicReview.user_id, undefined);
  assert.equal(publicReview.withdrawal_id, undefined);
  const publicPayout = (await request('/api/public/site')).result.payouts[0];
  assert.equal(publicPayout.transactionTail, '7890');
  assert.equal(publicPayout.transaction_id, undefined);
  assert.equal((await post(`/api/admin/payout-proofs/${publicPayout.id}/edit`, {
    amount: 1200, transaction_id: 'UTRNEW1234567890', paid_at: new Date().toISOString()
  }, admin)).status, 200);
  const editedPayout = (await request('/api/public/site')).result.payouts[0];
  assert.equal(editedPayout.amount, 1200);
  assert.equal(editedPayout.transactionTail, '7890');
  assert.equal((await post(`/api/admin/customer-reviews/${publicReview.id}/delete`, {}, admin)).status, 200);
  assert.equal((await post(`/api/admin/payout-proofs/${publicPayout.id}/delete`, {}, admin)).status, 200);
  assert.equal((await request('/api/public/site')).result.reviews.length, 0);
  assert.equal((await request('/api/public/site')).result.payouts.length, 0);
  assert.equal((await request('/api/worker', { cookie: first })).result.withdrawals.find(item => item.id === payoutRequest.id).review_pending, false);
  await db.updateOne('users', { id: firstMe.id }, { $set: { balance: 1000 } });
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, first)).status, 200);
  const duplicatePayoutRequest = (await db.find('withdrawals', { user_id: firstMe.id, status: 'pending' }, { sort: { id: -1 } }))[0];
  assert.equal((await post(`/api/admin/withdrawals/${duplicatePayoutRequest.id}`, { status: 'paid', transaction_id: 'UTRNEW1234567890' }, admin)).status, 409);
  assert.equal((await db.findOne('withdrawals', { id: duplicatePayoutRequest.id })).status, 'pending');
  const summary = (await request('/api/admin', { cookie: admin })).result.summary;
  assert.equal(summary.income, 999 + 1999 + 299.7 + 99);
  assert.equal(summary.payout, 1200);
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
  const logoutLogin = await post('/api/admin/login', { mobile: '9000000000', password: 'another-secure-admin-pass' });
  assert.equal(logoutLogin.status, 200);
  assert.ok(logoutLogin.cookie);
  assert.equal((await post('/api/logout', {}, logoutLogin.cookie)).status, 200);
  assert.equal((await request('/api/me', { cookie: logoutLogin.cookie })).status, 401);
});

test('second-level referrals earn 0.5 percent', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worknest-referral-test-'));
  const { app, db } = await createApp({
    uploadDir: dir,
    db: createMemoryStore(),
    adminMobile: '9000000000',
    adminPassword: 'a-secure-admin-password'
  });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function post(url, body, cookie) {
    const headers = { origin: base, 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    const response = await fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: response.status, result: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  const admin = (await post('/api/admin/login', { mobile: '9000000000', password: 'a-secure-admin-password' })).cookie;
  const keyA = (await post('/api/admin/keys', { kind: 'registration', plan: 999 }, admin)).result;
  assert.equal((await post('/api/register', { mobile: '9111111111', name: 'A', key: keyA.key, password: 'WorkerPass123!' })).status, 200);
  const loginA = await post('/api/login', { mobile: '9111111111', password: 'WorkerPass123!' });
  const meA = await fetch(base + '/api/me', { headers: { origin: base, cookie: loginA.cookie } }).then(response => response.json());

  const keyB = (await post('/api/admin/keys', { kind: 'registration', plan: 1999 }, admin)).result;
  assert.equal((await post('/api/register', {
    mobile: '9222222222', name: 'B', key: keyB.key, password: 'WorkerPass456!',
    referral: meA.referral_code
  })).status, 200);
  const loginB = await post('/api/login', { mobile: '9222222222', password: 'WorkerPass456!' });
  const meB = await fetch(base + '/api/me', { headers: { origin: base, cookie: loginB.cookie } }).then(response => response.json());
  assert.equal((await db.findOne('users', { mobile: '9111111111' })).balance, 100);

  const keyC = (await post('/api/admin/keys', { kind: 'registration', plan: 4999 }, admin)).result;
  assert.equal((await post('/api/register', {
    mobile: '9333333333', name: 'C', key: keyC.key, password: 'WorkerPass789!',
    referral: meB.referral_code
  })).status, 200);

  const updatedA = await db.findOne('users', { mobile: '9111111111' });
  const updatedB = await db.findOne('users', { mobile: '9222222222' });
  assert.equal(updatedA.balance, 125);
  assert.equal(updatedB.balance, 250);
  assert.equal(await db.count('ledger', { user_id: updatedA.id, kind: 'referral', note: 'Second-level referral: 9333333333' }), 1);
});

test('free member IDs get real withdrawable rewards and can upgrade', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worknest-free-test-'));
  const { app, db } = await createApp({ uploadDir: dir, db: createMemoryStore(), adminMobile: '9000000000', adminPassword: 'a-secure-admin-password' });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, cookie) => {
    const response = await fetch(base + url, {
      method, headers: { origin: base, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, result: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const post = (url, body, cookie) => call('POST', url, body, cookie);
  const get = (url, cookie) => call('GET', url, undefined, cookie);
  const newKey = async plan => (await post('/api/admin/keys', { kind: 'registration', plan }, admin)).result.key;
  const admin = (await post('/api/admin/login', { mobile: '9000000000', password: 'a-secure-admin-password' })).cookie;
  await post('/api/register', { mobile: '9111111111', name: 'Sponsor', password: 'FirstPass123!', key: await newKey(999) });
  const sponsor = await db.findOne('users', { mobile: '9111111111' });

  const details = { name: 'Free Member', mobile: '9222222222', referral: sponsor.referral_code };
  assert.equal((await post('/api/admin/free-members', details)).status, 401);
  assert.equal((await post('/api/admin/free-members', { ...details, mobile: '123' }, admin)).status, 400);
  assert.equal((await post('/api/admin/free-members', { ...details, referral: 'nope' }, admin)).status, 400);
  const created = await post('/api/admin/free-members', details, admin);
  assert.equal(created.status, 201);
  assert.equal((await post('/api/admin/free-members', details, admin)).status, 409);
  assert.equal((await db.findOne('users', { id: sponsor.id })).balance, 0);

  const first = await post('/api/login', { mobile: details.mobile, password: created.result.temporaryPassword });
  assert.equal((await get('/api/worker', first.cookie)).status, 403);
  await post('/api/password', { current: created.result.temporaryPassword, password: 'MemberPass123!' }, first.cookie);
  const member = (await post('/api/login', { mobile: details.mobile, password: 'MemberPass123!' })).cookie;
  assert.equal((await post('/api/admin/free-members', { ...details, mobile: '9333333333' }, member)).status, 403);

  await db.updateOne('users', { mobile: details.mobile }, { $set: { last_activity: '2020-01-01T00:00:00.000Z' } });
  assert.equal((await get('/api/me', member)).result.expired, false);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const task = { plan: '0', date, title: 'Free task', instructions: 'Do it', reward: 10, screenshot: false };
  assert.equal((await post('/api/admin/tasks', { ...task, reward: 11 }, admin)).status, 400);
  assert.equal((await post('/api/admin/tasks', { ...task, plan: '' }, admin)).status, 400);
  assert.equal((await post('/api/admin/tasks', task, admin)).status, 200);
  assert.equal((await post('/api/admin/tasks', { ...task, reward: 1 }, admin)).status, 400);
  const work = (await get('/api/worker', member)).result;
  assert.equal(work.tasks.length, 1);
  assert.equal((await post(`/api/tasks/${work.tasks[0].id}/submit`, {}, member)).status, 200);
  assert.equal((await get('/api/me', member)).result.balance, 0);
  const submission = await db.findOne('submissions', { task_id: work.tasks[0].id });
  assert.equal((await post(`/api/admin/submissions/${submission.id}`, { status: 'approved', note: '' }, admin)).status, 200);
  assert.equal((await get('/api/me', member)).result.balance, 10);
  await db.updateOne('users', { mobile: details.mobile }, { $set: { balance: 1010 } });
  assert.equal((await post('/api/withdrawals', { amount: 1000, method: 'UPI', details: 'id@upi' }, member)).status, 200);

  const key = await newKey(1999);
  assert.equal((await post('/api/upgrade', { key: 'wrong' }, member)).status, 400);
  assert.equal((await post('/api/upgrade', { key }, member)).result.plan, 1999);
  const upgraded = (await get('/api/me', member)).result;
  assert.equal(upgraded.plan, 1999);
  assert.equal(upgraded.balance, 10);
  assert.equal(upgraded.expired, false);
  assert.equal((await db.findOne('users', { id: sponsor.id })).balance, 100);
  assert.equal((await post('/api/upgrade', { key: await newKey(1999) }, member)).status, 400);
  assert.equal((await post('/api/register', { mobile: '9444444444', name: 'Reuse', password: 'FirstPass123!', key })).status, 400);
});
