'use strict';

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = value => `₹${Number(value).toLocaleString('en-IN')}`;
const date = value => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '—';
const shortDate = value => value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }) : '—';
const badge = value => `<span class="badge ${esc(value)}">${esc(({ pending: 'Pending', approved: 'Approved', rejected: 'Rejected', paid: 'Paid', expired: 'Inactive', blocked: 'Blocked', verified: 'Verified', active: 'Active', open: 'Open', closed: 'Closed', applied: 'Applied', reviewing: 'Reviewing', selected: 'Selected' })[value] || value)}</span>`;
let config, me, data, tab = 'overview';
let publicJobs = [];
let publicJobsLoadError = '';
let pendingJobsTabAfterLogin = false;
let toastTimer;
let publicChatTimer;
let adminChatTimer;
let workerReviewTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}
async function api(url, method = 'GET', body) {
  const options = { method, cache: 'no-store', credentials: 'same-origin' };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) { options.headers = { 'Content-Type': 'application/json' }; options.body = JSON.stringify(body); }
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
function whatsapp(message) {
  return config.whatsapp ? `https://wa.me/${config.whatsapp}?text=${encodeURIComponent(message)}` : '';
}
function contact(label, message, cls = 'button light') {
  const link = whatsapp(message);
  return link ? `<a class="${cls}" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>` : `<span class="fineprint">WhatsApp number not set.</span>`;
}
function openAuth(mode) {
  const register = mode === 'register';
  $('#login-form').classList.toggle('hidden', register);
  $('#forgot-password-button').classList.toggle('hidden', register);
  $('#register-form').classList.toggle('hidden', !register);
  $('#password-reset-request-form').classList.add('hidden');
  $('#back-to-login').classList.add('hidden');
  $('#password-reset-request-result').textContent = '';
  $('#login-tab').classList.toggle('selected', !register);
  $('#register-tab').classList.toggle('selected', register);
  $('#auth-title').textContent = register ? 'Create Your ID' : 'Welcome Back';
  $('#auth-error').textContent = '';
  if (!$('#auth-dialog').open) $('#auth-dialog').showModal();
}
function referralLink(code) {
  return `${location.origin}/?ref=${encodeURIComponent(code)}`;
}
function openAdvertiserAuth(mode) {
  const register = mode === 'register';
  $('#advertiser-login-form').classList.toggle('hidden', register);
  $('#advertiser-register-form').classList.toggle('hidden', !register);
  $('#advertiser-login-tab').classList.toggle('selected', !register);
  $('#advertiser-register-tab').classList.toggle('selected', register);
  $('#advertiser-error').textContent = '';
  if (!$('#advertiser-login-dialog').open) $('#advertiser-login-dialog').showModal();
}
function renderPlans() {
  $('#plan-cards').innerHTML = config.plans.map((p, i) => `<article class="plan-card ${i === 3 || i === 4 ? 'featured' : ''}"><div class="plan-num">PLAN 0${i + 1}${i === 3 || i === 4 ? ' · POPULAR' : ''}</div><div class="plan-price">${money(p.price)}</div><span class="plan-label">PDF guide + online class included</span><div class="plan-divider"></div><div class="plan-detail"><span>Daily task limit</span><strong>Up to ${p.tasks}/day</strong></div><div class="plan-detail"><span>Maximum task rewards</span><strong>Up to ${money(p.daily)}/day</strong></div><div class="plan-detail"><span>Plan-matched jobs</span><strong>Apply when posted</strong></div><div class="plan-detail"><span>Direct referrer's reward*</span><strong>${money(Math.round(p.price * 0.05))} once</strong></div>${contact('Contact for Plan', `Hello, I want ${money(p.price)} plan information.`, 'button primary')}</article>`).join('');
}
function jobPaymentLabel(job) {
  return job.payment_timing === 'monthly'
    ? `${money(job.pay_amount)} per month`
    : `${money(job.pay_amount)} after completion`;
}
function jobPaymentTimingLabel(job) {
  return `${jobPaymentLabel(job)} · ${job.payment_timing === 'monthly' ? 'Monthly' : 'On completion'}`;
}
function jobDescription(value) {
  return esc(value).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*\*/g, '');
}
function publicJobCard(job) {
  return `<article class="job-card"><div class="eyebrow">Eligible plan · ${money(job.plan)}</div><h3>${esc(job.title)}</h3><p>${jobDescription(job.description)}</p><div class="job-payment">${esc(jobPaymentLabel(job))}</div><button class="button primary" data-public-job-apply="${job.id}">Apply after login</button></article>`;
}
function renderPublicJobs() {
  const container = $('#public-jobs-list');
  if (!container) return;
  if (publicJobsLoadError) container.innerHTML = `<p class="error">Job opportunities could not be loaded. Please refresh the page to try again.</p>`;
  else if (!publicJobs.length) container.innerHTML = empty('No job opportunities are currently posted. Please check back later.');
  else container.innerHTML = publicJobs.map(publicJobCard).join('');
}
function workerJobsView() {
  return `<div class="panel"><h3>Opportunities for your ${money(me.plan)} plan</h3><p class="fineprint">Apply once to a job that matches your plan. Selection and earnings are not guaranteed; payment follows the schedule posted for the described work.</p><div class="job-list">${data.jobs.length ? data.jobs.map(job => `<article class="job-card"><div class="eyebrow">${money(job.plan)} plan · ${badge(job.status)}</div><h3>${esc(job.title)}</h3><p>${jobDescription(job.description)}</p><div class="job-payment">${esc(jobPaymentLabel(job))}</div>${job.application ? `<p>Your application: ${badge(job.application.status)}</p>` : job.status === 'open' ? `<button class="button primary" data-action="apply-job" data-id="${job.id}">Apply for this job</button>` : '<p class="fineprint">Applications are closed.</p>'}</article>`).join('') : empty('There are no opportunities for your plan right now.')}</div></div>`;
}
function stat(label, value) { return `<div class="stat"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`; }
function empty(message = 'No information available yet.') { return `<p class="fineprint">${esc(message)}</p>`; }
function withdrawalIssueControl(withdrawal) {
  if (withdrawal.complaint) {
    return `<div>${badge(withdrawal.complaint.status)}<br><span class="list-meta">${esc(withdrawal.complaint.message)}</span></div>`;
  }
  return ['pending', 'paid'].includes(withdrawal.status)
    ? `<button class="button light" data-action="report-withdrawal-issue" data-id="${withdrawal.id}">Report payout issue</button>`
    : '—';
}
function table(headers, rows) {
  if (!rows.length) return empty();
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function planOptions() { return config.plans.map(p => `<option value="${p.price}">${money(p.price)}</option>`).join(''); }
function payoutReviewForm(withdrawal) {
  return `<form class="review-request" data-form="customer-review" data-withdrawal-id="${withdrawal.id}"><strong>How was your payout of ${money(withdrawal.amount)}?</strong><p class="fineprint">Your review will be public under “Verified customer”; your name and account details will not be shown.</p><label>Rating<select name="rating" required><option value="">Choose 1–5 stars</option><option value="5">5 — Excellent</option><option value="4">4 — Good</option><option value="3">3 — Okay</option><option value="2">2 — Poor</option><option value="1">1 — Very poor</option></select></label><label>Your review<textarea name="comment" maxlength="1000" required placeholder="Share honest feedback about this payout"></textarea></label><button class="button primary">Submit rating and review</button></form>`;
}
function customerReviewCard(withdrawal) {
  if (!withdrawal.review) return '';
  return `<div class="panel"><h3>Your payout review</h3><p><strong>${withdrawal.review.rating} / 5</strong> — ${esc(withdrawal.review.comment)}</p><div class="inline"><button class="button light" data-action="edit-my-review" data-id="${withdrawal.review.id}" data-rating="${withdrawal.review.rating}" data-comment="${esc(withdrawal.review.comment)}">Edit review</button><button class="button light" data-action="delete-my-review" data-id="${withdrawal.review.id}">Delete review</button></div></div>`;
}
function coinDashboard() {
  const transactionTypes = {
    'purchase-key': 'Purchase key redeemed',
    'wallet-conversion': 'Wallet converted to coins',
    'coin-sale': 'Coins sold to Main Wallet',
    'game-entry': 'Legacy activity'
  };
  const dailyChange = data.coinPriceInfo.dailyChange;
  const dailyChangePercent = data.coinPriceInfo.dailyChangePercent;
  const dailyChangeLabel = `${dailyChange > 0 ? '+' : ''}${money(dailyChange)} (${dailyChangePercent > 0 ? '+' : ''}${dailyChangePercent}%)`;
  return `<div class="stats">${stat('Coins available', data.coins.balance)}${stat('Current coin value', `${money(config.coinPrice)} / coin`)}${stat('Estimated coin balance value', money(data.coins.balance * config.coinPrice))}${stat("Today's price change", dailyChangeLabel)}</div>
    <div class="panel"><p class="fineprint">The coin price can go up or down; buying and selling do not automatically change it. Coins can be sold at the current rate into your Main Wallet. Purchase keys use the price confirmed when the key is issued, while wallet conversions and sales use the current rate.</p></div>
    <div class="columns"><div class="panel"><h3>Redeem a coin purchase key</h3><p class="fineprint">Ask the administrator for payment instructions. After payment is confirmed, they issue a one-time key at the current rate; redeem it here.</p>${contact('Ask about coin keys', `Hello, I am member ${me.mobile} and want to buy coins at the current price of ${money(config.coinPrice)} per coin.`)}<form class="form" data-form="coin-redeem"><label>One-time purchase key<input name="key" maxlength="100" required></label><button class="button primary">Add coins</button></form></div>
    <div class="panel"><h3>Convert wallet balance to coins</h3><p class="fineprint">1 coin costs ${money(config.coinPrice)} at the current rate. Coins can later be sold at the current rate into your Main Wallet.</p><div class="wallet-balance"><span>Available wallet balance</span><strong>${money(me.balance)}</strong></div><form class="form" data-form="coin-convert"><label>Number of coins<input type="number" name="coins" min="1" max="10000" step="1" required></label><button class="button primary">Convert wallet balance</button></form></div></div>
    <div class="columns"><div class="panel"><h3>Sell coins</h3><p class="fineprint">Coins are credited to your Main Wallet at the current rate of ${money(config.coinPrice)} per coin. Main Wallet withdrawal rules still apply.</p><form class="form" data-form="coin-sell"><label>Number of coins<input type="number" name="coins" min="1" max="${Math.min(data.coins.balance, 10000)}" step="1" required></label><button class="button primary" ${data.coins.balance < 1 ? 'disabled' : ''}>Sell coins to Main Wallet</button></form></div><div class="panel"><h3>Coin activity</h3>${table(['Date','Activity','Coin change','Transaction value'], data.coins.transactions.map(item => [
      esc(date(item.created_at)), esc(transactionTypes[item.type] || item.type),
      `${item.coins > 0 ? '+' : ''}${esc(item.coins)}`, item.amount ? esc(money(item.amount)) : '—'
    ]))}</div></div>`;
}
function formsAccount() {
  const newPasswordField = me.role === 'worker'
    ? '<label>New password<input type="password" name="password" minlength="8" maxlength="200" pattern="(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])(?=.*[^A-Za-z0-9 ]).{8,200}" title="Use at least 8 characters with uppercase, lowercase, a number, and a symbol." autocomplete="new-password" required><small>At least 8 characters, with uppercase, lowercase, a number, and a symbol.</small></label>'
    : '<label>New password (at least 12 characters)<input type="password" name="password" minlength="12" maxlength="200" required></label>';
  return `<div class="panel"><h3>Change Password</h3><form class="form" data-form="password"><label>Current password<input type="password" name="current" required></label>${newPasswordField}<button class="button primary">Change password</button></form></div>`;
}
function workerView() {
  const p = config.plans.find(x => x.price === me.plan);
  if (tab === 'overview') return `<div class="stats">${stat('Available balance', money(me.balance))}${stat('Your plan', money(me.plan))}${stat("Today's tasks", `${data.tasks.length} / ${p.tasks}`)}${stat('Withdrawal processing', `Within ${config.withdrawalWorkingDays} working days`)}</div>
    ${data.withdrawals.filter(w => w.review_pending).map(payoutReviewForm).join('')}
    ${data.withdrawals.filter(w => w.review).map(customerReviewCard).join('')}
    ${me.expired ? `<div class="alert">Your account is inactive. Reactivation is optional and costs ${money(me.plan * 30 / 100)} (30% of your plan price). This is a renewal charge, not a separate deactivation penalty.<div class="inline">${contact('Contact on WhatsApp', `I want information about optional account renewal for mobile ${me.mobile}.`)}</div><form class="inline" data-form="renew"><input name="key" placeholder="Renewal key" required><button class="button primary">Renew account</button></form></div>` : ''}
    <div class="columns"><div class="panel"><h3>Today's tasks</h3>${data.tasks.length ? data.tasks.map(t => `<div class="item"><div class="item-head"><div><h4>${esc(t.title)}</h4><p>${esc(t.instructions)}</p><span class="list-meta">${money(t.reward)} ${t.screenshot ? ' · Screenshot required' : ''}</span></div>${t.status ? badge(t.status) : ''}</div>${t.link ? `<p><a class="button light" href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Open task</a></p>` : ''}${t.note ? `<p>Admin: ${esc(t.note)}</p>` : ''}${!t.status && !me.expired ? `<form class="inline" data-form="task" data-id="${t.id}" enctype="multipart/form-data">${t.screenshot ? '<input type="file" name="screenshot" accept="image/png,image/jpeg,image/webp" required>' : '<input type="file" name="screenshot" accept="image/png,image/jpeg,image/webp" aria-label="Optional screenshot">'}<button class="button primary">Submit</button></form>` : ''}</div>`).join('') : empty("No tasks are available today.")}</div>
    <div class="panel"><h3>Your referral code</h3><p>Share this link when someone registers. You receive 5% of their plan fee directly. If your referral refers someone else, you receive 0.5% of that plan fee, rounded to the nearest rupee.</p><label>Referral link<input class="key-result" id="referral-link" value="${esc(referralLink(me.referral_code))}" readonly></label><div class="inline"><button type="button" class="button primary" data-action="copy-referral-link">Copy link</button><button type="button" class="button light" data-action="share-referral-link">Share link</button></div><p class="fineprint">${data.referrals.length} direct team members · Daily status is based on viewing an ad today.</p>${table(['Team member','Joining date','Daily ad status'], data.referrals.map(member => [esc(member.name), esc(shortDate(member.created_at)), `<span class="badge ${member.active ? 'approved' : 'expired'}">${member.active ? 'Active' : 'Inactive'}</span>`]))}</div></div>
    ${data.campaigns.length ? `<div class="panel"><h3>Sponsored ads</h3><p class="fineprint">Viewing an ad marks you active for today.</p>${data.campaigns.map(ad => `<article class="campaign-card" data-campaign-id="${ad.id}"><span class="eyebrow">Sponsored · ${esc(ad.business_name)}</span><h3>${esc(ad.headline)}</h3><p>${esc(ad.message)}</p><a class="button light" href="${esc(ad.link)}" target="_blank" rel="noopener noreferrer">View offer ↗</a></article>`).join('')}</div>` : ''}`;
  if (tab === 'wallet') return `<div class="columns"><div class="panel"><h3>Withdrawal request</h3><div class="wallet-balance"><span>Available balance</span><strong>${money(me.balance)}</strong></div><p class="fineprint">Minimum withdrawal: ₹1,000. The amount is reserved from your balance when you request it and returned if the request is declined. Approved requests are processed within ${config.withdrawalWorkingDays} working days.</p><form class="form" data-form="withdraw"><label>Amount (₹)<input type="number" min="1000" step="1" name="amount" required></label><label>Method<select name="method"><option value="UPI">UPI</option><option value="bank">Bank account</option></select></label><label>UPI ID or account number, IFSC, and account name<textarea name="details" maxlength="300" required></textarea></label><button class="button primary">Submit request</button></form></div><div class="panel"><h3>Withdrawal history</h3><p class="fineprint">If a withdrawal is pending or marked paid but you have not received it, report the issue here. Reports are private to you and the admin; a public notice appears only after admin verification. Do not include an OTP, PIN, or password.</p>${table(['Date','Amount','Status','Note','Payout issue'], data.withdrawals.map(w => [esc(date(w.created_at)), esc(money(w.amount)), badge(w.status), esc(w.note || '—'), withdrawalIssueControl(w)]))}</div></div>${data.withdrawals.filter(w => w.review_pending).map(payoutReviewForm).join('')}${data.withdrawals.filter(w => w.review).map(customerReviewCard).join('')}<div class="panel"><h3>Earnings history</h3>${table(['Date','Type','Amount','Details'], data.ledger.map(l => [esc(date(l.created_at)), esc(l.kind), esc(money(l.amount)), esc(l.note)]))}</div>`;
  if (tab === 'coins') return coinDashboard();
  if (tab === 'jobs') return workerJobsView();
  if (tab === 'learning') return `<div class="panel"><h3>Your learning materials</h3><p class="fineprint">${esc(data.training.description)}</p><div class="inline">${data.training.guideUrl ? `<a class="button light" href="${esc(data.training.guideUrl)}" target="_blank" rel="noopener noreferrer">Open PDF guide ↗</a>` : ''}${data.training.classUrl ? `<a class="button primary" href="${esc(data.training.classUrl)}" target="_blank" rel="noopener noreferrer">Join online class ↗</a>` : ''}</div>${!data.training.guideUrl && !data.training.classUrl ? '<p class="fineprint">Training links will appear here when the administrator adds them.</p>' : ''}</div>`;
  if (tab === 'webinars') return `<div class="panel"><h3>Webinars · ₹99</h3><p class="fineprint">Pay via WhatsApp first, then submit a request. The link will be available after the admin confirms payment.</p>${contact('Contact us to pay', `I want to pay ₹99 for a webinar. Mobile: ${me.mobile}`)}${data.webinars.length ? data.webinars.map(w => `<div class="item"><div class="item-head"><div><h4>${esc(w.title)}</h4><span class="list-meta">${esc(date(w.starts_at))}</span></div>${w.status ? badge(w.status) : ''}</div><div class="inline">${w.link ? `<a class="button primary" href="${esc(w.link)}" target="_blank" rel="noopener noreferrer">Open webinar ↗</a>` : !w.status ? `<button class="button light" data-action="webinar-request" data-id="${w.id}">Request payment confirmation</button>` : ''}</div></div>`).join('') : empty()}</div>`;
  return formsAccount();
}
function siteSettingsField(settings, name, label, multiline = false, hint = '') {
  const value = esc(settings[name] || '');
  const control = multiline
    ? `<textarea name="${name}" maxlength="${name.startsWith('faq') || name === 'trainingDescription' ? 2000 : 20000}" rows="5">${value}</textarea>`
    : `<input name="${name}" type="${name.includes('Email') || name === 'email' ? 'email' : name.startsWith('social') || name.endsWith('Url') ? 'url' : 'text'}" maxlength="2048" value="${value}">`;
  return `<label>${label}${control}${hint ? `<small>${hint}</small>` : ''}</label>`;
}
function adminView() {
  if (tab === 'withdrawal-complaints') return `<div class="panel"><h3>Payout issue reports</h3><p class="fineprint">Review the payment record and contact the customer privately. Verifying a report displays an anonymous site-wide notice until you mark it resolved. Dismiss reports you cannot verify; never publish customer account details.</p>${table(['Reported','Customer','Withdrawal','Customer report','Status','Review'], data.withdrawalComplaints.map(complaint => [esc(date(complaint.created_at)), esc(`${complaint.name} · ${complaint.mobile}`), `${esc(money(complaint.amount))} · ${esc(complaint.withdrawal_status)}`, esc(complaint.message), badge(complaint.status), complaint.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="withdrawal-complaint-status" data-status="verified" data-id="${complaint.id}">Verify &amp; publish notice</button><button class="button light" data-action="withdrawal-complaint-status" data-status="dismissed" data-id="${complaint.id}">Dismiss</button><button class="button light" data-action="withdrawal-complaint-status" data-status="resolved" data-id="${complaint.id}">Resolve</button></div>` : complaint.status === 'verified' ? `<button class="button primary" data-action="withdrawal-complaint-status" data-status="resolved" data-id="${complaint.id}">Mark resolved</button>` : '—']))}</div>`;
  if (tab === 'overview') {
    const s = data.summary, r = data.reviews;
    const reviewed = r.total - r.pending;
    return `<div class="stats">${stat('Total workers', data.users.length)}${stat('Total income', money(s.income))}${stat('Total payouts', money(s.payout))}${stat('Pending tasks', r.pending)}${stat("Today's income / payouts", `${money(s.income_today)} / ${money(s.payout_today)}`)}${stat("Today's task rewards", money(s.task_rewards_today))}${stat('This month income / payouts', `${money(s.income_month)} / ${money(s.payout_month)}`)}${stat('Approval rate', reviewed ? `${Math.round(r.approved / reviewed * 100)}%` : '—')}${stat('Pending withdrawals', data.pendingWithdrawals)}</div><div class="panel"><h3>Worker activity today</h3>${table(['Name / mobile','Plan','Submitted today','Status','Actions'], data.users.map(u => [esc(`${u.name} · ${u.mobile}`), esc(money(u.plan)), esc(u.submitted_today ? `${u.submitted_today} tasks` : 'No tasks'), u.blocked ? badge('blocked') : u.expired ? badge('expired') : badge('Active'), `<div class="inline"><button class="button light" data-action="toggle-user-block" data-id="${u.id}" data-blocked="${u.blocked ? 'true' : 'false'}">${u.blocked ? 'Unblock' : 'Block'}</button><button class="button light" data-action="delete-user" data-id="${u.id}">Delete</button></div>`]))}</div>`;
  }
  if (tab === 'jobs') return `<div class="panel"><h3 id="job-form-title">Post a member job opportunity</h3><p class="fineprint">Set the eligible paid plan, payment amount, and whether payment is monthly or after completion. Applying does not guarantee selection or income; agree the work and payment terms with the selected member.</p><form class="form form-grid" id="admin-job-form" data-form="job"><label class="wide">Job title<input name="title" maxlength="120" required></label><label class="wide">Work and eligibility details<textarea name="description" maxlength="3000" required></textarea></label><label>Required plan<select name="plan">${planOptions()}</select></label><label>Payment amount (₹)<input type="number" name="pay_amount" min="1" max="10000000" step="1" required></label><label>Payment schedule<select name="payment_timing"><option value="monthly">Monthly</option><option value="completion">After work is completed</option></select></label><div class="inline wide"><button class="button primary" id="job-form-submit">Publish job</button><button class="button light hidden" id="cancel-job-edit" type="button" data-action="cancel-job-edit">Cancel edit</button></div></form></div><div class="panel"><h3>Posted opportunities</h3><p class="fineprint">Closing a job stops new applications; existing applications remain in the admin history.</p>${table(['Job','Eligible plan','Payment','Status','Actions'], data.jobs.map(job => [esc(job.title), esc(money(job.plan)), esc(jobPaymentTimingLabel(job)), badge(job.status), `<div class="inline"><button class="button light" data-action="edit-job" data-id="${job.id}">Edit</button><button class="button light" data-action="job-status" data-status="${job.status === 'open' ? 'closed' : 'open'}" data-id="${job.id}">${job.status === 'open' ? 'Close applications' : 'Reopen'}</button></div>`]))}</div><div class="panel"><h3>Job applications</h3>${table(['Job','Member','Plan','Posted payment','Applied','Status','Review'], data.jobApplications.map(application => [esc(application.job_title), esc(`${application.name} · ${application.mobile}`), esc(money(application.plan)), esc(jobPaymentTimingLabel(application)), esc(date(application.created_at)), badge(application.status), application.status === 'rejected' ? '—' : `<div class="inline">${application.status === 'applied' ? `<button class="button light" data-action="job-application-status" data-status="reviewing" data-id="${application.id}">Reviewing</button>` : ''}${application.status !== 'selected' ? `<button class="button primary" data-action="job-application-status" data-status="selected" data-id="${application.id}">Select</button>` : ''}<button class="button light" data-action="job-application-status" data-status="rejected" data-id="${application.id}">Reject</button></div>`]))}</div>`;
  if (tab === 'keys') return `<div class="columns"><div class="panel"><h3>Generate registration keys</h3><p class="fineprint">Confirm the course and training payment before issuing a key. The plan fee covers the PDF guide and online class; task rewards are separate and only credited after approved work. Add the actual learning links under Website, policies &amp; reviews.</p><form class="form" data-form="key"><input type="hidden" name="kind" value="registration"><label>Plan<select name="plan">${planOptions()}</select></label><label>Number of keys (1–100)<input type="number" name="count" min="1" max="100" value="1" required></label><button class="button primary">Generate keys</button></form></div><div class="panel"><h3>Generate renewal key</h3><p class="fineprint">For inactive accounts only. The fee is 30% of the worker's plan.</p><form class="form" data-form="key"><input type="hidden" name="kind" value="renewal"><label>Worker mobile number<input name="mobile" pattern="[0-9]{10}" required></label><button class="button primary">Generate renewal key</button></form></div></div><div id="key-result"></div><div class="panel"><h3>Key history</h3><p class="fineprint">Generated and used keys are listed here. Older keys created before key history was added cannot be recovered.</p>${table(['Key','Type','Plan','Status','Created','Used','Worker'], data.keys.map(k => [esc(k.key || 'Unavailable (legacy key)'), esc(k.kind), esc(k.plan ? money(k.plan) : '—'), k.used_at ? 'Used' : 'Available', esc(date(k.created_at)), esc(k.used_at ? date(k.used_at) : '—'), esc(k.name ? `${k.name} · ${k.mobile}` : k.mobile || '—')]))}</div>`;
  if (tab === 'coin-keys') return `<div class="panel"><h3>Manage current coin price</h3><p class="fineprint">Current rate: ${money(data.coinPriceInfo.price)} per coin · Today's change: ${data.coinPriceInfo.dailyChange > 0 ? '+' : ''}${money(data.coinPriceInfo.dailyChange)} (${data.coinPriceInfo.dailyChangePercent > 0 ? '+' : ''}${data.coinPriceInfo.dailyChangePercent}%). Purchases and sales do not change the rate automatically.</p><form class="form form-grid" data-form="coin-price"><label>New price per coin (₹)<input type="number" name="price" min="1" max="1000000" step="1" value="${data.coinPriceInfo.price}" required></label><button class="button primary">Update coin price</button></form></div><div class="panel"><h3>Generate coin purchase keys</h3><p class="fineprint">Confirm payment before issuing a one-time key. Each key is locked to the current rate of ${money(config.coinPrice)} per coin.</p><form class="form form-grid" data-form="coin-key"><label>Points per key<input type="number" name="coins" min="1" max="10000" step="1" required></label><label>Number of keys<input type="number" name="count" min="1" max="100" value="1" required></label><button class="button primary wide">Generate purchase keys</button></form><div id="coin-key-result"></div></div><div class="panel"><h3>Coin key history</h3>${table(['Points','Rate at issue','Purchase amount','Status','Created','Redeemed','Member'], data.coinKeys.map(key => [esc(key.coins), esc(money(key.price_per_coin ?? 21)), esc(money(key.coins * (key.price_per_coin ?? 21))), key.used_at ? 'Redeemed' : 'Available', esc(date(key.created_at)), esc(key.used_at ? date(key.used_at) : '—'), esc(key.name ? `${key.name} · ${key.mobile}` : '—')]))}</div><div class="panel"><h3>Member coin activity</h3>${table(['Date','Member','Activity','Coin change','Transaction value'], data.coinTransactions.map(item => [
    esc(date(item.created_at)), esc(item.name ? `${item.name} · ${item.mobile}` : '—'),
    esc(({ 'purchase-key': 'Purchase key', 'wallet-conversion': 'Wallet conversion', 'coin-sale': 'Coin sale', 'game-entry': 'Legacy activity' })[item.type] || item.type),
    `${item.coins > 0 ? '+' : ''}${esc(item.coins)}`, item.amount ? esc(money(item.amount)) : '—'
  ]))}</div>`;
  if (tab === 'advertisers') return `<div class="columns"><div class="panel"><h3>Issue advertiser registration key</h3><p class="fineprint">Verify the payment first, then enter the amount received. Each key works once for one advertiser account.</p><form class="form" data-form="advertiser-registration-key"><label>Verified amount received (₹)<input type="number" name="amount" min="1" max="1000000" step="1" required></label><button class="button primary">Generate registration key</button></form><div id="advertiser-registration-key-result"></div></div><div class="panel"><h3>Issue advertiser balance keys</h3><p class="fineprint">Confirm payment before issuing keys. Each key credits its stated amount to one advertiser ad wallet and can only be used once.</p><form class="form form-grid" data-form="advertiser-balance-key"><label>Amount per key (₹)<input type="number" name="amount" min="1" max="1000000" step="1" required></label><label>Number of keys<input type="number" name="count" min="1" max="100" value="1" required></label><button class="button primary wide">Generate balance keys</button></form><div id="advertiser-balance-key-result"></div></div></div><div class="panel"><h3>Advertiser registration key history</h3>${table(['Key','Verified payment','Status','Created','Used','Advertiser'], data.advertiserRegistrationKeys.map(key => [esc(key.key), esc(money(key.amount)), key.used_at ? 'Used' : 'Available', esc(date(key.created_at)), esc(key.used_at ? date(key.used_at) : '—'), esc(key.business_name ? `${key.business_name} · ${key.email}` : '—')]))}</div><div class="panel"><h3>Advertiser balance key history</h3>${table(['Key','Amount','Status','Created','Redeemed by'], data.advertiserBalanceKeys.map(key => [esc(key.key), esc(money(key.amount)), key.used_at ? 'Redeemed' : 'Available', esc(date(key.created_at)), esc(key.business_name ? `${key.business_name} · ${key.email}` : '—')]))}</div><div class="panel"><h3>Legacy balance requests</h3><p class="fineprint">New balance additions must use a one-time balance key. For an old pending request, verify any payment and issue a key above; then reject the legacy request to prevent a duplicate credit.</p>${table(['Requested','Business','Email','Amount','Status','Action'], data.advertiserTransactions.filter(item => item.type === 'topup').map(item => [esc(date(item.created_at)), esc(item.business_name || '—'), esc(item.email || '—'), esc(money(item.amount)), badge(item.status), item.status === 'pending' ? `<button class="button light" data-action="advertiser-topup-status" data-status="rejected" data-id="${item.id}">Close legacy request</button>` : '—']))}</div><div class="panel"><h3>Advertiser accounts</h3>${table(['Business','Email','Phone','Balance','Status','Joined','Action'], data.advertisers.map(advertiser => [esc(advertiser.business_name), esc(advertiser.email), esc(advertiser.phone), esc(money(advertiser.balance)), badge(advertiser.status), esc(date(advertiser.created_at)), `<button class="button light" data-action="advertiser-status" data-status="${advertiser.status === 'blocked' ? 'verified' : 'blocked'}" data-id="${advertiser.id}">${advertiser.status === 'blocked' ? 'Unblock' : 'Block'}</button>`]))}</div><div class="panel"><h3>Ad requests · ₹199 / 24 hours</h3><p class="fineprint">Approving an ad deducts ₹199 from the advertiser's available balance. Active ads appear on worker dashboards for 24 hours.</p>${table(['Business','Available balance','Ad','Status','Created','Action'], data.campaigns.map(campaign => {
    const status = campaign.status === 'active' && Date.parse(campaign.ends_at) <= Date.now() ? 'expired' : campaign.status;
    const advertiser = data.advertisers.find(item => item.id === campaign.advertiser_id);
    return [esc(campaign.business_name), esc(money(advertiser?.balance || 0)), `${esc(campaign.headline)}<br><span class="list-meta">${esc(campaign.message)}</span><br><a href="${esc(campaign.link)}" target="_blank" rel="noopener noreferrer">Destination ↗</a>`, badge(status), esc(date(campaign.created_at)), campaign.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="campaign-status" data-status="active" data-id="${campaign.id}">Approve &amp; charge ₹199</button><button class="button light" data-action="campaign-status" data-status="rejected" data-id="${campaign.id}">Reject</button></div>` : campaign.status === 'active' ? esc(`Ends ${date(campaign.ends_at)}`) : '—'];
  }))}</div>`;
  if (tab === 'tasks') return `<div class="columns"><div class="panel"><h3>Create daily tasks</h3><p class="fineprint">Task count and total reward for each plan cannot exceed its daily limits. The ₹999 plan pays ₹10 per task. Keep the sum of task rewards within the plan's daily earnings limit. Only publish campaign actions permitted by the relevant platform's rules; describe the task and any sponsorship transparently.</p><form class="form form-grid" data-form="create-task"><label>Plan<select name="plan">${planOptions()}</select></label><label>Date (India)<input type="date" name="date" value="${esc(new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata'}).format(new Date()))}" required></label><label class="wide">Title<input name="title" maxlength="120" required></label><label class="wide">Instructions<textarea name="instructions" maxlength="2000" required></textarea></label><label class="wide">Task link (optional, HTTPS)<input type="url" name="link" maxlength="2048" placeholder="https://..."></label><label>Task rate (₹)<input type="number" name="reward" min="1" step="1" required></label><label>Screenshot<select name="screenshot"><option value="false">Optional</option><option value="true">Required</option></select></label><button class="button primary wide">Create task</button></form></div><div class="panel"><h3>Created tasks</h3>${table(['Date','Plan','Task','Link','Rate',''], data.tasks.map(t => [esc(t.date), esc(money(t.plan)), esc(t.title), t.link ? `<a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : '—', esc(money(t.reward)), `<button class="button light" data-action="delete-task" data-id="${t.id}">Delete</button>`]))}</div></div>`;
  if (tab === 'reviews') return `<div class="panel"><h3>Task review</h3>${table(['Worker','Task','Amount','Screenshot','Status','Action'], data.submissions.map(s => [esc(`${s.name} · ${s.mobile}`), `${esc(s.title)}<br><span class="list-meta">${esc(s.date)}</span>`, esc(money(s.reward)), s.has_screenshot ? `<a class="submission-preview-link" href="/api/admin/submissions/${s.id}/screenshot" target="_blank" rel="noopener noreferrer"><img class="submission-preview" src="/api/admin/submissions/${s.id}/screenshot" alt="Screenshot from ${esc(s.name)}" loading="lazy"></a>` : '—', badge(s.status), s.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="review" data-status="approved" data-id="${s.id}">Approve</button><button class="button light" data-action="review" data-status="rejected" data-id="${s.id}">Reject</button></div>` : esc(s.note)]))}</div>`;
  if (tab === 'withdrawals') return `<div class="panel"><h3>Withdrawal requests</h3><p class="fineprint">Mark a withdrawal paid only after sending the payment. Enter its actual transaction ID; the public proof shows only the final four characters and never exposes the worker's name or payment details. The customer is asked for a review after a confirmed payout.</p>${table(['Worker','Request','Details','Status','Action'], data.withdrawals.map(w => [esc(`${w.name} · ${w.mobile}`), `${esc(money(w.amount))}<br>${esc(date(w.created_at))}<br><span class="list-meta">Process within ${config.withdrawalWorkingDays} working days</span>`, `${esc(w.method)}<br>${esc(w.details)}${w.transaction_id ? `<br><span class="list-meta">Txn: ${esc(w.transaction_id)}</span>` : ''}`, badge(w.status), w.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="withdraw-review" data-status="paid" data-id="${w.id}">Mark paid</button><button class="button light" data-action="withdraw-review" data-status="rejected" data-id="${w.id}">Reject</button></div>` : esc(w.note)]))}</div>`;
  if (tab === 'site') {
    const s = data.siteSettings;
    return `<div class="panel"><h3>About and business details</h3><p class="fineprint">Enter verified, current details only. Do not claim a registration or address that the business does not have.</p><form class="form form-grid" data-form="site-settings">
      ${siteSettingsField(s,'founderName','Founder name')}${siteSettingsField(s,'legalEntity','Legal business name')}
      ${siteSettingsField(s,'registrationType','Registration type (MSME/Udyam, GST, Pvt Ltd, LLP, or other)')}${siteSettingsField(s,'registrationNumber','Registration number')}
      ${siteSettingsField(s,'officeAddress','Business / correspondence address',true)}${siteSettingsField(s,'phone','Public phone')}
      ${siteSettingsField(s,'email','Public email')}
      <h3 class="wide">Training included with enrollment</h3>
      <p class="fineprint wide">Add the real PDF guide and online-class URLs. These links are only shown in signed-in worker accounts; use links with suitable access controls.</p>
      ${siteSettingsField(s,'trainingDescription','Training package description',true)}
      ${siteSettingsField(s,'trainingGuideUrl','PDF guide HTTPS link')}
      ${siteSettingsField(s,'trainingClassUrl','Online class HTTPS link')}
      <h3 class="wide">Official social profile links (HTTPS)</h3>
      ${siteSettingsField(s,'socialInstagram','Instagram URL')}${siteSettingsField(s,'socialFacebook','Facebook URL')}
      ${siteSettingsField(s,'socialYoutube','YouTube URL')}${siteSettingsField(s,'socialLinkedin','LinkedIn URL')}
      ${siteSettingsField(s,'socialX','X URL')}
      <h3 class="wide">Policy page content</h3>
      <p class="fineprint wide">These are editable publishing fields, not legal advice. Have the final policies reviewed for your business before publishing.</p>
      ${siteSettingsField(s,'privacyPolicy','Privacy Policy',true)}${siteSettingsField(s,'terms','Terms and Conditions',true)}
      ${siteSettingsField(s,'refundPolicy','Refund Policy',true)}
      <h3 class="wide">FAQ answers</h3>
      ${siteSettingsField(s,'faqSafety','Kya ye safe hai?',true)}${siteSettingsField(s,'faqPayout','Payout kitne din mein milta hai?',true)}
      ${siteSettingsField(s,'faqEarnings','Kitna kama sakte hain?',true)}
      ${siteSettingsField(s,'faqJoiningFee','Joining fee kis cheez ke liye hai?',true)}
      <button class="button primary wide">Save website information</button></form></div>
      <div class="panel"><h3>Published customer reviews</h3><p class="fineprint">Reviews are tied to confirmed payouts and publish immediately. Edit or remove a review here if needed.</p>${table(['Date','Rating','Review','Action'], data.customerReviews.filter(review => review.status === 'published').map(review => [esc(date(review.created_at)), `${review.rating} / 5`, esc(review.comment), `<div class="inline"><button class="button light" data-action="edit-public-review" data-id="${review.id}" data-rating="${review.rating}" data-comment="${esc(review.comment)}">Edit</button><button class="button light" data-action="delete-public-review" data-id="${review.id}">Delete</button></div>`]))}</div>
      <div class="panel"><h3>Published payout records</h3><p class="fineprint">Only real payments marked paid are listed. Public pages show the last four transaction ID characters, amount and date; no account or contact details.</p>${table(['Date','Amount','Public transaction reference','Action'], data.payoutProofs.map(proof => [esc(date(proof.paid_at)), esc(money(proof.amount)), `••••${esc(proof.transactionTail)}`, `<div class="inline"><button class="button light" data-action="edit-payout-proof" data-id="${proof.id}" data-amount="${proof.amount}" data-paid-at="${esc(proof.paid_at)}" data-transaction-id="${esc(proof.transactionId)}">Edit</button><button class="button light" data-action="delete-payout-proof" data-id="${proof.id}">Delete</button></div>`]))}</div>`;
  }
  if (tab === 'workers') {
    const resetRequests = data.passwordResetRequests.filter(request => request.status === 'pending');
    return `<div id="password-reset-result"></div><div class="panel"><div class="item-head"><div><h3>Password reset requests</h3><p class="fineprint">Verify the registered mobile before sending a one-time temporary password. Passwords are never saved in this Excel-friendly CSV.</p></div><a class="button light" href="/api/admin/password-reset-requests.csv">Download CSV for Excel</a></div>${table(['Requested','Customer','Status','Action'], resetRequests.map(request => [esc(date(request.created_at)), esc(`${request.name} · ${request.mobile}`), badge(request.status), `<button class="button primary" data-action="reset-user-password" data-id="${request.user_id}" data-reset-request-user="${request.user_id}">Reset password</button>`]))}</div><div class="panel"><h3>Workers and notices</h3><p class="fineprint">Save an empty message to remove the popup notice.</p>${table(['Name / mobile','Plan','Balance','Coins','Submitted today','Notice'], data.users.map(u => [esc(`${u.name} · ${u.mobile}`), `${esc(money(u.plan))} ${u.expired ? badge('expired') : ''}`, esc(money(u.balance)), esc(u.coin_balance), esc(u.submitted_today), `<form class="inline" data-form="notice" data-id="${u.id}"><input name="notice" maxlength="500" value="${esc(u.notice)}" placeholder="Notice"><button class="button light">Save</button><button type="button" class="button light" data-action="reset-user-password" data-id="${u.id}">Reset password</button></form>`]))}</div>`;
  }
  if (tab === 'webinars') return `<div class="columns"><div class="panel"><h3>Create webinar</h3><form class="form" data-form="webinar"><label>Title<input name="title" maxlength="120" required></label><label>Time<input type="datetime-local" name="starts_at" required></label><label>HTTPS meeting link<input type="url" name="link" required></label><button class="button primary">Create webinar</button></form></div><div class="panel"><h3>Payment requests · ₹99</h3>${table(['Worker','Webinar','Status','Action'], data.webinarRequests.map(r => [esc(`${r.name} · ${r.mobile}`), esc(r.title), badge(r.status), r.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="webinar-review" data-status="approved" data-id="${r.id}">Confirm</button><button class="button light" data-action="webinar-review" data-status="rejected" data-id="${r.id}">Reject</button></div>` : '—']))}</div></div><div class="panel"><h3>Webinar list</h3>${table(['Title','Time'], data.webinars.map(w => [esc(w.title),esc(date(w.starts_at))]))}</div>`;
  if (tab === 'chats') return `<div class="panel"><h3>Live support chats</h3><p class="fineprint">Reply to real visitors here. Messages are saved and new visitor messages appear after refreshing.</p><div id="admin-chat-list">${data.chats.length ? data.chats.map(chat => `<article class="chat-admin-thread"><div class="chat-admin-thread-head"><strong>${esc(chat.name)}</strong><span>${esc(date(chat.updated_at))}</span></div><div class="chat-admin-messages">${chat.messages.map(message => `<div class="chat-message ${esc(message.sender)}">${esc(message.text)}</div>`).join('')}</div><form class="chat-admin-compose" data-chat-reply="${esc(chat.chatId)}"><input name="message" maxlength="1000" required placeholder="Reply as support…"><button type="submit">Send</button></form></article>`).join('') : '<p class="fineprint">No chats yet.</p>'}</div></div>`;
  if (tab === 'ledger') return `<div class="panel"><h3>Recent transactions</h3><p class="fineprint">Income includes registrations, renewals, and approved webinar payments. Payouts include withdrawals that were actually paid.</p>${table(['Date','Worker','Type','Amount','Details'], data.ledger.map(l => [esc(date(l.created_at)),esc(l.mobile || '—'),esc(l.kind),esc(money(l.amount)),esc(l.note)]))}</div>`;
  return formsAccount();
}
function advertiserView() {
  const campaigns = data.campaigns;
  const transactionTypes = { topup: 'Legacy balance request', 'topup-key': 'Balance key redeemed', 'ad-charge': 'Ad charge' };
  return `<div class="stats">${stat('Available ad balance', money(data.balance))}${stat('Ad price', `${money(199)} / 24 hours`)}</div><div class="columns"><div class="panel"><h3>Add ad-wallet balance</h3><p class="fineprint">Pay the administrator using the confirmed payment instructions. After payment is verified, redeem the one-time balance key here. Each approved ad costs ₹199 for 24 hours.</p><form class="form" data-form="advertiser-balance-key-redeem"><label>Advertiser balance key<input name="key" maxlength="100" required></label><button class="button primary">Redeem balance key</button></form>${contact('WhatsApp for payment instructions', `Hello, I need a balance key for my advertiser account (${me.email}).`)}</div><div class="panel"><h3>Run an ad · ₹199 / 24 hours</h3><p class="fineprint">Submit your ad for review. Once approved, ₹199 is deducted from your balance and the ad runs for 24 hours. Current balance: ${money(data.balance)}.</p><form class="form" data-form="campaign"><label>Ad headline<input name="headline" maxlength="100" required></label><label>Ad message<textarea name="message" maxlength="500" required></textarea></label><label>Destination link (HTTPS)<input type="url" name="link" maxlength="2048" placeholder="https://example.com" required></label><button class="button primary">Submit ad request</button></form></div></div><div class="columns"><div class="panel"><h3>Your ad requests</h3>${table(['Ad','Price','Status','Duration'], campaigns.map(campaign => [
    `${esc(campaign.headline)}<br><span class="list-meta">${esc(campaign.message)}</span>`,
    esc(money(campaign.price)),
    badge(campaign.status === 'active' && Date.parse(campaign.ends_at) <= Date.now() ? 'expired' : campaign.status),
    campaign.started_at ? `${esc(date(campaign.started_at))} – ${esc(date(campaign.ends_at))}` : campaign.status === 'pending' ? 'Waiting for ad review and balance charge' : 'Not started'
  ]))}</div><div class="panel"><h3>Balance history</h3>${table(['Date','Activity','Amount','Status'], data.transactions.map(item => [esc(date(item.created_at)), esc(transactionTypes[item.type] || item.type), esc(money(item.amount)), badge(item.status)]))}</div></div>`;
}
function renderDashboard() {
  if (data.coinPriceInfo) config.coinPrice = data.coinPriceInfo.price;
  const isAdmin = me.role === 'admin';
  const isAdvertiser = me.role === 'advertiser';
  const mustChangePassword = me.role === 'worker' && me.must_change_password;
  const tabs = mustChangePassword ? [['account','Change password']] : isAdmin ? [['overview','Dashboard'],['jobs','Jobs & applications'],['keys','Registration keys'],['coin-keys','Coin keys & points'],['tasks','Manage tasks'],['reviews','Task review'],['withdrawals','Withdrawals'],['withdrawal-complaints','Payout issues'],['site','Website, policies & reviews'],['workers','Workers'],['advertisers','Advertisers & ads'],['webinars','Webinars'],['chats','Live chat'],['ledger','Ledger'],['account','Account']] : isAdvertiser ? [['campaigns','My ads'],['account','Account']] : [['overview','My tasks'],['jobs','Job opportunities'],['learning','Learning materials'],['wallet','Wallet'],['coins',`Coins (1 = ${money(config.coinPrice)})`],['webinars','Webinars'],['account','Account']];
  $('#dashboard').innerHTML = `<div class="dash-head"><div><div class="eyebrow">${isAdmin ? 'ADMIN WORKSPACE' : isAdvertiser ? 'ADVERTISER WORKSPACE' : 'WORKER WORKSPACE'}</div><h1>Hello, ${esc(me.name)} 👋</h1><p>${isAdmin ? 'Monitor your team and activity.' : isAdvertiser ? 'Create and track your ads.' : 'Your work and progress for today.'}</p></div><div class="dash-actions"><button class="button refresh-button" data-action="refresh">Refresh ↻</button><button class="button logout-button" data-action="logout">Log out</button></div></div>${mustChangePassword ? '<p class="fineprint">Your password was reset by an admin. Change it to continue.</p>' : ''}<nav class="dash-nav">${tabs.map(([id,label]) => `<button data-tab="${id}" class="${tab === id ? 'active' : ''}">${label}</button>`).join('')}</nav>${isAdmin ? adminView() : isAdvertiser ? (tab === 'account' ? formsAccount() : advertiserView()) : workerView()}`;
  clearInterval(adminChatTimer);
  clearInterval(workerReviewTimer);
  if (isAdmin && tab === 'chats') {
    adminChatTimer = setInterval(async () => {
      try {
        data = await api('/api/admin');
        renderDashboard();
      } catch (error) {
        clearInterval(adminChatTimer);
      }
    }, 3000);
  }
  if (me.role === 'worker' && !mustChangePassword) {
    workerReviewTimer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const previousPending = new Set(data.withdrawals.filter(withdrawal => withdrawal.review_pending).map(withdrawal => withdrawal.id));
        data = await api('/api/worker');
        const newPayout = data.withdrawals.some(withdrawal => withdrawal.review_pending && !previousPending.has(withdrawal.id));
        if (newPayout && ['overview', 'wallet'].includes(tab)) {
          renderDashboard();
          toast('Your payout is complete — please rate your experience.');
        }
      } catch (error) {
        clearInterval(workerReviewTimer);
        toast(error.message);
      }
    }, 30000);
  }
}
async function loadDashboard(profile) {
  me = profile || await api('/api/me');
  $('#site-header').classList.add('authenticated');
  if (me.role === 'worker' && me.must_change_password) {
    tab = 'account';
    data = {};
  } else {
    data = await api(me.role === 'admin' ? '/api/admin' : me.role === 'advertiser' ? '/api/advertiser/campaigns' : '/api/worker');
    if (data.coinPriceInfo) config.coinPrice = data.coinPriceInfo.price;
  }
  $('#landing').classList.add('hidden');
  $('#dashboard').classList.remove('hidden');
  renderDashboard();
  if (me.role === 'worker') trackCampaignViews();
  if (me.role === 'worker' && me.notice && sessionStorage.getItem('notice') !== `${me.id}:${me.notice}`) {
    $('#notice-text').textContent = me.notice;
    sessionStorage.setItem('notice', `${me.id}:${me.notice}`);
    $('#notice-dialog').showModal();
  }
  function trackCampaignViews() {
    const cards = [...document.querySelectorAll('[data-campaign-id]')];
    if (!cards.length) return;
    const report = card => {
      card.dataset.viewReported = 'true';
      api(`/api/ads/${card.dataset.campaignId}/view`, 'POST', {}).catch(error => toast(error.message));
    };
    if (!('IntersectionObserver' in window)) {
      cards.forEach(report);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          observer.unobserve(entry.target);
          report(entry.target);
        }
      }
    }, { threshold: 0.5 });
    cards.forEach(card => observer.observe(card));
  }
}
function formObject(form) { return Object.fromEntries(new FormData(form)); }
document.addEventListener('click', async event => {
  if (event.target.closest('[data-action="copy-referral-link"]')) {
    const link = $('#referral-link');
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.value);
      toast('Referral link copied.');
    } catch {
      link.select();
      document.execCommand('copy');
      toast('Referral link copied.');
    }
    return;
  }
  if (event.target.closest('[data-action="share-referral-link"]')) {
    const link = $('#referral-link')?.value;
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join Social Money Nest',
          text: 'Join using my referral link:',
          url: link
        });
      } catch (error) {
        if (error.name !== 'AbortError') toast(error.message);
      }
    } else {
      try {
        await navigator.clipboard.writeText(link);
        toast('Sharing is unavailable; referral link copied.');
      } catch {
        toast('Please copy the referral link manually.');
      }
    }
    return;
  }
  const open = event.target.closest('[data-open]');
  if (open) {
    if (open.dataset.open === 'coins') {
      if (me?.role === 'worker') { tab = 'coins'; renderDashboard(); }
      else if (me) toast('Coins are available to member accounts.');
      else $('#coins-info')?.scrollIntoView({ behavior: 'smooth' });
    } else if (open.dataset.open === 'advertiser-login') openAdvertiserAuth('login');
    else openAuth(open.dataset.open);
  }
  if (event.target.closest('#close-auth')) $('#auth-dialog').close();
  if (event.target.closest('#close-advertiser-login')) $('#advertiser-login-dialog').close();
  if (event.target.closest('#login-tab')) openAuth('login');
  if (event.target.closest('#register-tab')) openAuth('register');
  if (event.target.closest('#forgot-password-button')) {
    $('#login-form').classList.add('hidden');
    $('#forgot-password-button').classList.add('hidden');
    $('#password-reset-request-form').classList.remove('hidden');
    $('#back-to-login').classList.remove('hidden');
    $('#password-reset-request-result').textContent = '';
    $('#auth-error').textContent = '';
    return;
  }
  if (event.target.closest('#back-to-login')) {
    $('#password-reset-request-form').reset();
    $('#password-reset-request-form').classList.add('hidden');
    $('#back-to-login').classList.add('hidden');
    $('#password-reset-request-result').textContent = '';
    $('#login-form').classList.remove('hidden');
    $('#forgot-password-button').classList.remove('hidden');
    $('#auth-error').textContent = '';
    return;
  }
  if (event.target.closest('#advertiser-login-tab')) openAdvertiserAuth('login');
  if (event.target.closest('#advertiser-register-tab')) openAdvertiserAuth('register');
  if (event.target.closest('#close-notice, #notice-ok')) $('#notice-dialog').close();
  const publicJobApply = event.target.closest('[data-public-job-apply]');
  if (publicJobApply) {
    if (me?.role === 'worker') {
      pendingJobsTabAfterLogin = false;
      tab = 'jobs';
      renderDashboard();
      $('#dashboard').scrollIntoView({ behavior: 'smooth' });
    } else if (me) {
      pendingJobsTabAfterLogin = false;
      toast('Job applications are for member accounts on the listed plan.');
    } else {
      pendingJobsTabAfterLogin = true;
      openAuth('login');
    }
    return;
  }
  const tabButton = event.target.closest('[data-tab]');
  if (tabButton) { tab = tabButton.dataset.tab; renderDashboard(); }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  try {
    const { action, id, status } = button.dataset;
    button.disabled = true;
    if (action === 'logout') { await api('/api/logout', 'POST', {}); location.reload(); return; }
    if (action === 'refresh') { await loadDashboard(); toast('Data updated.'); return; }
    if (action === 'edit-job') {
      const job = data.jobs.find(item => item.id === Number(id));
      if (!job) throw new Error('Job opportunity not found.');
      const form = $('#admin-job-form');
      form.dataset.id = job.id;
      form.elements.title.value = job.title;
      form.elements.description.value = job.description;
      form.elements.plan.value = job.plan;
      form.elements.pay_amount.value = job.pay_amount;
      form.elements.payment_timing.value = job.payment_timing;
      $('#job-form-title').textContent = 'Edit member job opportunity';
      $('#job-form-submit').textContent = 'Save job changes';
      $('#cancel-job-edit').classList.remove('hidden');
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      button.disabled = false;
      return;
    }
    if (action === 'cancel-job-edit') {
      const form = $('#admin-job-form');
      form.reset();
      delete form.dataset.id;
      $('#job-form-title').textContent = 'Post a member job opportunity';
      $('#job-form-submit').textContent = 'Publish job';
      $('#cancel-job-edit').classList.add('hidden');
      button.disabled = false;
      return;
    }
    if (action === 'apply-job') {
      await api(`/api/jobs/${id}/apply`, 'POST', {});
      await loadDashboard();
      toast('Job application submitted.');
      return;
    }
    if (action === 'job-status') await api(`/api/admin/jobs/${id}/status`, 'POST', { status });
    if (action === 'job-application-status') await api(`/api/admin/job-applications/${id}/status`, 'POST', { status });
    if (action === 'reset-user-password') {
      if (!confirm('Reset this worker’s password? Their current sessions will be revoked and they must change the temporary password after login.')) { button.disabled = false; return; }
      const result = await api(`/api/admin/users/${id}/reset-password`, 'POST', {});
      document.querySelectorAll(`[data-reset-request-user="${id}"]`).forEach(requestButton => requestButton.closest('tr')?.remove());
      $('#password-reset-result').innerHTML = `<div class="panel"><h3>Temporary password — copy it now</h3><div class="key-result">${esc(result.temporaryPassword)}</div><p class="fineprint">After verifying the registered mobile, send this one-time password to the customer through WhatsApp. It is not included in the CSV; the customer must change it after login.</p></div>`;
      toast('Password reset. The temporary password is shown once.');
      return;
    }
    if (action === 'webinar-request') await api(`/api/webinars/${id}/request`, 'POST', {});
    if (action === 'delete-public-review') {
      if (!confirm('Delete this published customer review?')) { button.disabled = false; return; }
      await api(`/api/admin/customer-reviews/${id}/delete`, 'POST', {});
    }
    if (action === 'edit-public-review') {
      const rating = prompt('Enter rating from 1 to 5:', button.dataset.rating);
      if (rating === null) { button.disabled = false; return; }
      const comment = prompt('Edit customer review:', button.dataset.comment);
      if (comment === null) { button.disabled = false; return; }
      await api(`/api/admin/customer-reviews/${id}/edit`, 'POST', { rating, comment });
    }
    if (action === 'edit-my-review') {
      const rating = prompt('Enter rating from 1 to 5:', button.dataset.rating);
      if (rating === null) { button.disabled = false; return; }
      const comment = prompt('Edit your review:', button.dataset.comment);
      if (comment === null) { button.disabled = false; return; }
      await api(`/api/reviews/${id}/edit`, 'POST', { rating, comment });
    }
    if (action === 'delete-my-review') {
      if (!confirm('Delete your published payout review?')) { button.disabled = false; return; }
      await api(`/api/reviews/${id}/delete`, 'POST', {});
    }
    if (action === 'delete-payout-proof') {
      if (!confirm('Remove this payout record from the public page? The withdrawal ledger will remain unchanged.')) { button.disabled = false; return; }
      await api(`/api/admin/payout-proofs/${id}/delete`, 'POST', {});
    }
    if (action === 'edit-payout-proof') {
      const amount = prompt('Edit payout amount (₹):', button.dataset.amount);
      if (amount === null) { button.disabled = false; return; }
      const transactionId = prompt('Edit transaction ID:', button.dataset.transactionId || '');
      if (transactionId === null) { button.disabled = false; return; }
      const paidAt = prompt('Edit payout date (YYYY-MM-DD or ISO datetime):', button.dataset.paidAt ? new Date(button.dataset.paidAt).toISOString().slice(0, 10) : '');
      if (paidAt === null) { button.disabled = false; return; }
      await api(`/api/admin/payout-proofs/${id}/edit`, 'POST', { amount, transaction_id: transactionId, paid_at: paidAt });
    }
    if (action === 'delete-task') {
      if (!confirm('Delete this task?')) { button.disabled = false; return; }
      await api(`/api/admin/tasks/${id}/delete`, 'POST', {});
    }
    if (action === 'toggle-user-block') {
      const blocked = button.dataset.blocked !== 'true';
      await api(`/api/admin/users/${id}/block`, 'POST', { blocked });
    }
    if (action === 'advertiser-status') await api(`/api/admin/advertisers/${id}/status`, 'POST', { status });
    if (action === 'advertiser-topup-status') await api(`/api/admin/advertiser-topups/${id}`, 'POST', { status });
    if (action === 'campaign-status') await api(`/api/admin/campaigns/${id}/status`, 'POST', { status });
    if (action === 'delete-user') {
      if (!confirm('Remove this customer from active users? Login will be disabled, but their task and financial history will be kept.')) { button.disabled = false; return; }
      await api(`/api/admin/users/${id}/delete`, 'POST', {});
    }
    if (action === 'review') {
      const note = prompt('Note (optional):');
      if (note === null) { button.disabled = false; return; }
      await api(`/api/admin/submissions/${id}`, 'POST', { status, note });
    }
    if (action === 'withdraw-review') {
      if (status === 'paid') {
        const transaction_id = prompt('Enter the actual payment transaction ID. Only its last 4 characters will appear publicly.');
        if (transaction_id === null || !transaction_id.trim()) { button.disabled = false; return; }
        await api(`/api/admin/withdrawals/${id}`, 'POST', { status, transaction_id });
      } else {
        const note = prompt('Note (optional):');
        if (note === null) { button.disabled = false; return; }
        await api(`/api/admin/withdrawals/${id}`, 'POST', { status, note });
      }
    }
    if (action === 'report-withdrawal-issue') {
      const message = prompt('Describe the payout issue (up to 1,000 characters). Do not include an OTP, PIN, or password:');
      if (message === null) { button.disabled = false; return; }
      await api(`/api/withdrawals/${id}/complaint`, 'POST', { message });
    }
    if (action === 'withdrawal-complaint-status') {
      await api(`/api/admin/withdrawal-complaints/${id}`, 'POST', { status });
    }
    if (action === 'webinar-review') await api(`/api/admin/webinar-requests/${id}`, 'POST', { status });
    await loadDashboard();
    toast('Updated successfully.');
  } catch (error) { button.disabled = false; toast(error.message); }
});
document.addEventListener('submit', async event => {
  const form = event.target;
  event.preventDefault();
  const submit = form.querySelector('button[type="submit"],button:not([type])');
  if (submit) submit.disabled = true;
  try {
    if (form.classList.contains('chat-admin-compose')) {
      const chatId = form.dataset.chatReply;
      await api(`/api/admin/chats/${encodeURIComponent(chatId)}/reply`, 'POST', formObject(form));
      await loadDashboard();
      toast('Reply sent.');
      return;
    }
    if (form.id === 'password-reset-request-form') {
      const result = await api('/api/password-reset-requests', 'POST', formObject(form));
      form.reset();
      form.classList.add('hidden');
      $('#password-reset-request-result').textContent = result.message;
      return;
    }
    if (form.id === 'login-form') {
      await api('/api/login', 'POST', formObject(form));
      $('#auth-dialog').close(); tab = pendingJobsTabAfterLogin ? 'jobs' : 'overview'; pendingJobsTabAfterLogin = false; await loadDashboard();
      return;
    }
    if (form.id === 'advertiser-login-form') {
      await api('/api/advertiser/login', 'POST', formObject(form));
      $('#advertiser-login-dialog').close(); tab = 'campaigns'; await loadDashboard();
      return;
    }
    if (form.id === 'advertiser-register-form') {
      const result = await api('/api/advertiser/register', 'POST', formObject(form));
      form.reset(); openAdvertiserAuth('login'); toast(result.message);
      return;
    }
    if (form.id === 'register-form') {
      await api('/api/register', 'POST', formObject(form));
      form.reset(); openAuth('login'); toast('Account created successfully. Log in using the password you created.'); return;
    }
    const type = form.dataset.form, values = formObject(form), id = form.dataset.id;
    if (type === 'job') {
      if (id) await api(`/api/admin/jobs/${id}`, 'PUT', values);
      else await api('/api/admin/jobs', 'POST', values);
      await loadDashboard();
      toast(id ? 'Job opportunity updated.' : 'Job opportunity published.');
      return;
    }
    if (type === 'password') { await api('/api/password', 'POST', values); toast('Password changed. Please login again.'); setTimeout(() => location.reload(), 1000); return; }
    if (type === 'customer-review') {
      values.withdrawal_id = form.dataset.withdrawalId;
      await api('/api/reviews', 'POST', values);
      await loadDashboard();
      toast('Thank you — your review has been published.');
      return;
    }
    if (type === 'coin-redeem') {
      await api('/api/coins/redeem-key', 'POST', values);
      await loadDashboard();
      toast('Coins added to your account.');
      return;
    }
    if (type === 'coin-convert') {
      await api('/api/coins/convert', 'POST', values);
      await loadDashboard();
      toast('Wallet balance converted to coins.');
      return;
    }
    if (type === 'coin-sell') {
      const result = await api('/api/coins/sell', 'POST', values);
      await loadDashboard();
      toast(`${result.proceeds.toLocaleString('en-IN')} rupees added to your Main Wallet.`);
      return;
    }
    if (type === 'coin-price') {
      await api('/api/admin/coin-price', 'POST', values);
      await loadDashboard();
      toast('Coin price updated.');
      return;
    }
    if (type === 'advertiser-registration-key') {
      const result = await api('/api/admin/advertiser-registration-keys', 'POST', values);
      await loadDashboard();
      $('#advertiser-registration-key-result').innerHTML = `<p class="fineprint">Key issued after recording verified payment of ${money(result.amount)}. Give it to the advertiser; it works once.</p><div class="key-result">${esc(result.key)}</div>`;
      return;
    }
    if (type === 'advertiser-balance-key') {
      const result = await api('/api/admin/advertiser-balance-keys', 'POST', values);
      const rows = result.keys.map((item, index) => `<div class="key-result">${index + 1}. ${esc(item.key)}</div>`).join('');
      await loadDashboard();
      $('#advertiser-balance-key-result').innerHTML = `<p class="fineprint">Issued ${result.count} one-time key(s), each worth ${money(result.amount)}. Give keys only after confirming payment.</p>${rows}`;
      return;
    }
    if (type === 'advertiser-balance-key-redeem') {
      const result = await api('/api/advertiser/redeem-balance-key', 'POST', values);
      await loadDashboard();
      toast(`${money(result.amount)} added to your advertiser balance.`);
      return;
    }
    if (type === 'site-settings') await api('/api/admin/site-settings', 'POST', values);
    if (type === 'campaign') {
      const result = await api('/api/advertiser/campaigns', 'POST', values);
      await loadDashboard();
      toast(result.message);
      return;
    }
    if (type === 'renew') await api('/api/renew', 'POST', values);
    if (type === 'task') await api(`/api/tasks/${id}/submit`, 'POST', new FormData(form));
    if (type === 'withdraw') await api('/api/withdrawals', 'POST', values);
    if (type === 'key') {
      const result = await api('/api/admin/keys', 'POST', values);
      const rows = result.keys.map((item, index) => `<div class="key-result">${index + 1}. ${esc(item.key)}</div>`).join('');
      await loadDashboard();
      $('#key-result').innerHTML = `<div class="panel"><h3>Generated keys</h3><p class="fineprint">${result.amount ? `Fee: ${esc(money(result.amount))} per key · ` : ''}Total: ${result.count}</p>${rows}<p class="fineprint">The keys are also saved in Key history below.</p></div>`;
      return;
    }
    if (type === 'coin-key') {
      const result = await api('/api/admin/coin-keys', 'POST', values);
      const rows = result.keys.map((item, index) => `<div class="key-result">${index + 1}. ${esc(item.key)}</div>`).join('');
      await loadDashboard();
      $('#coin-key-result').innerHTML = `<p class="fineprint">Generated ${result.count} key(s) for ${result.coins} points each at ${money(result.price)} per coin. Total confirmed purchase amount: ${money(result.amount)}. These keys are shown only once.</p>${rows}`;
      return;
    }
    if (type === 'create-task') { values.screenshot = values.screenshot === 'true'; await api('/api/admin/tasks', 'POST', values); }
    if (type === 'notice') await api(`/api/admin/users/${id}/notice`, 'POST', values);
    if (type === 'webinar') { values.starts_at = new Date(values.starts_at).toISOString(); await api('/api/admin/webinars', 'POST', values); }
    await loadDashboard();
    toast('Saved successfully.');
  } catch (error) {
    if (form.closest('#auth-dialog')) $('#auth-error').textContent = error.message;
    else if (form.closest('#advertiser-login-dialog')) $('#advertiser-error').textContent = error.message;
    else toast(error.message);
  } finally { if (submit) submit.disabled = false; }
});
async function init() {
  const message = $('#app-loading-message');
  const retry = $('#retry-app');
  retry.hidden = true;
  message.textContent = 'Checking your session…';
  try {
    const [configResult, profileResult, jobsResult] = await Promise.allSettled([
      api('/api/config'), api('/api/me'), api('/api/jobs')
    ]);
    if (configResult.status === 'rejected') throw configResult.reason;
    config = configResult.value;
    const payoutNotice = $('#payout-status-notice');
    if (payoutNotice) {
      payoutNotice.hidden = !config.payoutNotice;
      payoutNotice.textContent = config.payoutNotice
        ? 'A payout issue has been reported and verified by the site administrator. Please contact support if you need help with your withdrawal.'
        : '';
    }
    if (jobsResult.status === 'fulfilled') publicJobs = jobsResult.value.jobs;
    else publicJobsLoadError = jobsResult.reason.message;
    renderPublicJobs();
    renderPlans();
    document.querySelectorAll('[data-open="coins"]').forEach(button => { button.textContent = `1 Coin = ${money(config.coinPrice)}`; });
    const coinPriceLabel = document.querySelector('#coin-current-price');
    if (coinPriceLabel) coinPriceLabel.textContent = money(config.coinPrice);
    const coinPriceChangeLabel = document.querySelector('#coin-price-daily-change');
    const coinPriceChange = Number.isFinite(config.coinPriceChange) ? config.coinPriceChange : 0;
    const coinPriceChangePercent = Number.isFinite(config.coinPriceChangePercent) ? config.coinPriceChangePercent : 0;
    if (coinPriceChangeLabel) coinPriceChangeLabel.textContent = `${coinPriceChange > 0 ? '+' : ''}${money(coinPriceChange)} (${coinPriceChangePercent > 0 ? '+' : ''}${coinPriceChangePercent}%)`;
    if (profileResult.status === 'rejected') {
      if (profileResult.reason.message !== 'Please log in.') throw profileResult.reason;
      $('#landing').classList.remove('hidden');
      $('#dashboard').classList.add('hidden');
      $('#site-header').classList.remove('authenticated');
    } else {
      await loadDashboard(profileResult.value);
    }
    document.body.classList.remove('app-loading');
  } catch (error) {
    message.textContent = 'Your workspace could not be loaded. Check your connection and try again.';
    retry.hidden = false;
    toast(error.message);
  }
}

// Floating Buttons Functionality
function setupFloatingButtons() {
  const whatsappBtn = $('#whatsapp-btn');
  const whatsappPopup = $('#whatsapp-popup');
  const closePopup = $('#close-whatsapp-popup');
  const chatForm = $('#chat-form');
  const chatInput = $('#chat-input');
  const chatMessages = $('#chat-messages');
  
  if (!whatsappBtn) return;

  let chatId = localStorage.getItem('socialMoneyChatId');
  let chatTimer;

  function renderMessages(messages) {
    chatMessages.innerHTML = messages.map(message => `
      <div class="chat-message ${esc(message.sender)}">
        ${esc(message.text)}
      </div>
    `).join('');
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  async function refreshChat() {
    if (!chatId) return;
    try {
      const result = await api(`/api/chat/${encodeURIComponent(chatId)}/messages`);
      renderMessages(result.messages);
    } catch (error) {
      if (/Chat session not found|Invalid chat session/i.test(error.message)) {
        chatId = null;
        localStorage.removeItem('socialMoneyChatId');
      } else {
        clearInterval(chatTimer);
      }
    }
  }

  async function openChat() {
    whatsappPopup.classList.toggle('show');
    await refreshChat();
    clearInterval(publicChatTimer);
    clearInterval(chatTimer);
    chatTimer = setInterval(refreshChat, 3000);
  }

  // A chat is only created once the visitor sends a message, so page views leave no empty threads.
  let chatStarting;
  async function ensureChat() {
    if (chatId) return;
    chatStarting ||= api('/api/chat/start', 'POST', { name: me?.name || 'Website visitor' })
      .then(result => {
        chatId = result.chatId;
        localStorage.setItem('socialMoneyChatId', chatId);
      })
      .finally(() => { chatStarting = null; });
    await chatStarting;
  }

  publicChatTimer = setInterval(refreshChat, 3000);

  whatsappBtn.addEventListener('click', openChat);
  
  closePopup.addEventListener('click', () => {
    whatsappPopup.classList.remove('show');
    clearInterval(chatTimer);
    clearInterval(publicChatTimer);
    publicChatTimer = setInterval(refreshChat, 3000);
  });

  chatForm.addEventListener('submit', async event => {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message) return;
    chatInput.value = '';
    try {
      await ensureChat();
      await api(`/api/chat/${encodeURIComponent(chatId)}/messages`, 'POST', { message });
      await refreshChat();
    } catch (error) {
      if (!chatInput.value) chatInput.value = message;
      toast(error.message);
    }
  });

  document.addEventListener('click', (e) => {
    if (!whatsappBtn.contains(e.target) && !whatsappPopup.contains(e.target)) {
      whatsappPopup.classList.remove('show');
    }
  });
}

function setupAutoScroll() {
  const planGrid = document.querySelector('.plan-grid');
  if (!planGrid) return;
  
  // Wait for the next frame to ensure DOM is fully rendered
  setTimeout(() => {
    let scrollPos = 0;
    const scrollSpeed = 2;
    
    setInterval(() => {
      const maxScroll = planGrid.scrollWidth - planGrid.clientWidth;
      
      if (maxScroll > 0) {
        scrollPos += scrollSpeed;
        
        if (scrollPos >= maxScroll) {
          scrollPos = 0;
        }
        
        planGrid.scrollLeft = scrollPos;
      }
    }, 15);
  }, 100);
}

$('#retry-app').addEventListener('click', init);
const referralCodeFromUrl = new URLSearchParams(location.search).get('ref')?.trim();
if (referralCodeFromUrl) {
  openAuth('register');
  const referralInput = document.querySelector('#register-form input[name="referral"]');
  if (referralInput) referralInput.value = referralCodeFromUrl;
}
init();
setupFloatingButtons();
