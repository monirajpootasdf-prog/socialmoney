'use strict';

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = value => `₹${Number(value).toLocaleString('en-IN')}`;
const date = value => value ? new Date(value).toLocaleString('hi-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '—';
const badge = value => `<span class="badge ${esc(value)}">${esc(({ pending: 'Pending', approved: 'Approved', rejected: 'Rejected', paid: 'Paid', expired: 'Inactive' })[value] || value)}</span>`;
let config, me, data, tab = 'overview';
let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}
async function api(url, method = 'GET', body) {
  const options = { method };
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
  $('#register-form').classList.toggle('hidden', !register);
  $('#login-tab').classList.toggle('selected', !register);
  $('#register-tab').classList.toggle('selected', register);
  $('#auth-title').textContent = register ? 'Create Your ID' : 'Welcome Back';
  $('#auth-error').textContent = '';
  if (!$('#auth-dialog').open) $('#auth-dialog').showModal();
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
  $('#plan-cards').innerHTML = config.plans.map((p, i) => `<article class="plan-card ${i === 3 || i === 4 ? 'featured' : ''}"><div class="plan-num">PLAN 0${i + 1}${i === 3 || i === 4 ? ' · POPULAR' : ''}</div><div class="plan-price">${money(p.price)}</div><span class="plan-label">Plan Fee</span><div class="plan-divider"></div><div class="plan-detail"><span>Daily Tasks</span><strong>${p.tasks} tasks</strong></div><div class="plan-detail"><span>Daily Earnings</span><strong>Max ${money(p.daily)}</strong></div><div class="plan-detail"><span>Withdrawal</span><strong>${p.days === 0 ? '3 hours' : p.days + ' days*'}</strong></div>${contact('Contact for Plan', `Hello, I want ${money(p.price)} plan information.`, 'button primary')}</article>`).join('');
}
function stat(label, value) { return `<div class="stat"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`; }
function empty(message = 'No information available yet.') { return `<p class="fineprint">${esc(message)}</p>`; }
function table(headers, rows) {
  if (!rows.length) return empty();
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function planOptions() { return config.plans.map(p => `<option value="${p.price}">${money(p.price)}</option>`).join(''); }
function formsAccount() {
  return `<div class="panel"><h3>पासवर्ड बदलें</h3><form class="form" data-form="password"><label>पुराना पासवर्ड<input type="password" name="current" required></label><label>नया पासवर्ड (कम से कम 12 अक्षर)<input type="password" name="password" minlength="12" maxlength="200" required></label><button class="button primary">पासवर्ड बदलें</button></form></div>`;
}
function workerView() {
  const p = config.plans.find(x => x.price === me.plan);
  if (tab === 'overview') return `<div class="stats">${stat('उपलब्ध बैलेंस', money(me.balance))}${stat('आपका प्लान', money(me.plan))}${stat('आज के टास्क', `${data.tasks.length} / ${p.tasks}`)}${stat('विथड्रॉल समय*', `${p.days} दिन`)}</div>
    ${me.expired ? `<div class="alert">आपकी ID निष्क्रिय है। पुनः चालू करने का शुल्क ${money(me.plan * 30 / 100)} है। WhatsApp पर भुगतान करके नवीनीकरण key लें।<div class="inline">${contact('WhatsApp पर संपर्क', `मुझे मोबाइल ${me.mobile} की ID renew करनी है।`)}</div><form class="inline" data-form="renew"><input name="key" placeholder="नवीनीकरण key" required><button class="button primary">ID चालू करें</button></form></div>` : ''}
    <div class="columns"><div class="panel"><h3>आज के टास्क</h3>${data.tasks.length ? data.tasks.map(t => `<div class="item"><div class="item-head"><div><h4>${esc(t.title)}</h4><p>${esc(t.instructions)}</p><span class="list-meta">${money(t.reward)} ${t.screenshot ? ' · स्क्रीनशॉट आवश्यक' : ''}</span></div>${t.status ? badge(t.status) : ''}</div>${t.note ? `<p>एडमिन: ${esc(t.note)}</p>` : ''}${!t.status && !me.expired ? `<form class="inline" data-form="task" data-id="${t.id}" enctype="multipart/form-data">${t.screenshot ? '<input type="file" name="screenshot" accept="image/png,image/jpeg,image/webp" required>' : '<input type="file" name="screenshot" accept="image/png,image/jpeg,image/webp" aria-label="वैकल्पिक स्क्रीनशॉट">'}<button class="button primary">सबमिट करें</button></form>` : ''}</div>`).join('') : empty('आज के टास्क अभी उपलब्ध नहीं हैं।')}</div>
    <div class="panel"><h3>आपका रेफरल कोड</h3><p>किसी को रजिस्टर करते समय यह कोड दें। उनके प्लान शुल्क का 5% निकटतम रुपये में आपके बैलेंस में जुड़ेगा। अगर आपके रेफरल ने किसी और को जोड़कर रजिस्टर कराया, तो उस प्लान शुल्क का 0.5% निकटतम रुपये में आपको मिलेगा।</p><div class="key-result">${esc(me.referral_code)}</div><p class="fineprint">${data.referrals.length} रेफरल · टास्क का भुगतान एडमिन की स्वीकृति के बाद मिलता है।</p></div></div>`;
  if (tab === 'wallet') return `<div class="columns"><div class="panel"><h3>विथड्रॉल अनुरोध</h3><p class="fineprint">कम से कम ₹1,000। अनुरोध करते ही राशि बैलेंस से आरक्षित होगी; अस्वीकृति पर वापस आ जाएगी। ${p.days} दिन की अवधि मैन्युअल भुगतान का लक्ष्य है, गारंटी नहीं।</p><form class="form" data-form="withdraw"><label>राशि (₹)<input type="number" min="1000" step="1" name="amount" required></label><label>माध्यम<select name="method"><option value="UPI">UPI</option><option value="bank">बैंक खाता</option></select></label><label>UPI ID या खाता नंबर, IFSC और नाम<textarea name="details" maxlength="300" required></textarea></label><button class="button primary">अनुरोध भेजें</button></form></div><div class="panel"><h3>विथड्रॉल इतिहास</h3>${table(['तारीख','राशि','स्थिति','टिप्पणी'], data.withdrawals.map(w => [esc(date(w.created_at)), esc(money(w.amount)), badge(w.status), esc(w.note || '—')]))}</div></div><div class="panel"><h3>कमाई का इतिहास</h3>${table(['तारीख','प्रकार','राशि','विवरण'], data.ledger.map(l => [esc(date(l.created_at)), esc(l.kind), esc(money(l.amount)), esc(l.note)]))}</div>`;
  if (tab === 'webinars') return `<div class="panel"><h3>वेबिनार · ₹99</h3><p class="fineprint">पहले WhatsApp पर भुगतान करें, फिर अनुरोध भेजें। एडमिन भुगतान की पुष्टि के बाद लिंक उपलब्ध कराएगा।</p>${contact('भुगतान के लिए संपर्क', `मुझे वेबिनार के लिए ₹99 का भुगतान करना है। मोबाइल: ${me.mobile}`)}${data.webinars.length ? data.webinars.map(w => `<div class="item"><div class="item-head"><div><h4>${esc(w.title)}</h4><span class="list-meta">${esc(date(w.starts_at))}</span></div>${w.status ? badge(w.status) : ''}</div><div class="inline">${w.link ? `<a class="button primary" href="${esc(w.link)}" target="_blank" rel="noopener noreferrer">वेबिनार खोलें ↗</a>` : !w.status ? `<button class="button light" data-action="webinar-request" data-id="${w.id}">भुगतान पुष्टि अनुरोध</button>` : ''}</div></div>`).join('') : empty()}</div>`;
  return formsAccount();
}
function adminView() {
  if (tab === 'overview') {
    const s = data.summary, r = data.reviews;
    const reviewed = r.total - r.pending;
    return `<div class="stats">${stat('कुल वर्कर', data.users.length)}${stat('कुल आय', money(s.income))}${stat('कुल भुगतान', money(s.payout))}${stat('लंबित टास्क', r.pending)}${stat('आज आय / भुगतान', `${money(s.income_today)} / ${money(s.payout_today)}`)}${stat('इस महीने आय / भुगतान', `${money(s.income_month)} / ${money(s.payout_month)}`)}${stat('स्वीकृति दर', reviewed ? `${Math.round(r.approved / reviewed * 100)}%` : '—')}${stat('लंबित विथड्रॉल', data.pendingWithdrawals)}</div><div class="panel"><h3>वर्कर की आज की गतिविधि</h3>${table(['नाम / मोबाइल','प्लान','आज सबमिट','स्थिति'], data.users.map(u => [esc(`${u.name} · ${u.mobile}`), esc(money(u.plan)), esc(u.submitted_today ? `${u.submitted_today} टास्क` : 'कोई टास्क नहीं'), u.expired ? badge('expired') : badge('सक्रिय')]))}</div>`;
  }
  if (tab === 'keys') return `<div class="columns"><div class="panel"><h3>रजिस्ट्रेशन key बनाएँ</h3><p class="fineprint">भुगतान की पुष्टि के बाद ही key और पासवर्ड ग्राहक को दें। ये केवल अभी दिखाई देंगे।</p><form class="form" data-form="key"><input type="hidden" name="kind" value="registration"><label>प्लान<select name="plan">${planOptions()}</select></label><button class="button primary">Key और पासवर्ड बनाएँ</button></form></div><div class="panel"><h3>नवीनीकरण key बनाएँ</h3><p class="fineprint">सिर्फ निष्क्रिय ID के लिए; शुल्क संबंधित प्लान का 30% है।</p><form class="form" data-form="key"><input type="hidden" name="kind" value="renewal"><label>वर्कर का मोबाइल<input name="mobile" pattern="[0-9]{10}" required></label><button class="button primary">नवीनीकरण key बनाएँ</button></form></div></div><div id="key-result"></div>`;
  if (tab === 'tasks') return `<div class="columns"><div class="panel"><h3>दैनिक टास्क बनाएँ</h3><p class="fineprint">प्रत्येक प्लान के लिए टास्क संख्या और कुल रेट उस प्लान की दैनिक सीमा से अधिक नहीं हो सकते। ₹999 प्लान में प्रति टास्क ₹10 है। सभी टास्क के रेट का योग निर्धारित दैनिक कमाई तक रखें। सबमिट न हुए टास्क हटाकर सुधार सकते हैं।</p><form class="form form-grid" data-form="create-task"><label>प्लान<select name="plan">${planOptions()}</select></label><label>तारीख (भारत)<input type="date" name="date" value="${esc(new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata'}).format(new Date()))}" required></label><label class="wide">शीर्षक<input name="title" maxlength="120" required></label><label class="wide">निर्देश<textarea name="instructions" maxlength="2000" required></textarea></label><label>टास्क रेट (₹)<input type="number" name="reward" min="1" step="1" required></label><label>स्क्रीनशॉट<select name="screenshot"><option value="false">वैकल्पिक</option><option value="true">आवश्यक</option></select></label><button class="button primary wide">टास्क बनाएँ</button></form></div><div class="panel"><h3>बनाए गए टास्क</h3>${table(['तारीख','प्लान','टास्क','रेट',''], data.tasks.map(t => [esc(t.date), esc(money(t.plan)), esc(t.title), esc(money(t.reward)), `<button class="button light" data-action="delete-task" data-id="${t.id}">हटाएँ</button>`]))}</div></div>`;
  if (tab === 'reviews') return `<div class="panel"><h3>टास्क समीक्षा</h3>${table(['वर्कर','टास्क','राशि','स्थिति','कार्रवाई'], data.submissions.map(s => [esc(`${s.name} · ${s.mobile}`), `${esc(s.title)}<br><span class="list-meta">${esc(s.date)}</span>`, esc(money(s.reward)), badge(s.status), `${s.has_screenshot ? `<a href="/api/admin/submissions/${s.id}/screenshot">स्क्रीनशॉट डाउनलोड</a><br>` : ''}${s.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="review" data-status="approved" data-id="${s.id}">स्वीकृत</button><button class="button light" data-action="review" data-status="rejected" data-id="${s.id}">अस्वीकृत</button></div>` : esc(s.note)} `]))}</div>`;
  if (tab === 'withdrawals') return `<div class="panel"><h3>विथड्रॉल अनुरोध</h3><p class="fineprint">भुगतान वास्तविक रूप से करने के बाद ही “भुगतान हुआ” चुनें। देय समय योजना के अनुसार अनुरोध की तारीख से है।</p>${table(['वर्कर','अनुरोध','विवरण','स्थिति','कार्रवाई'], data.withdrawals.map(w => [esc(`${w.name} · ${w.mobile}`), `${esc(money(w.amount))}<br>${esc(date(w.created_at))}<br><span class="list-meta">लक्ष्य: ${esc(config.plans.find(p => p.price === w.plan).days)} दिन</span>`, `${esc(w.method)}<br>${esc(w.details)}`, badge(w.status), w.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="withdraw-review" data-status="paid" data-id="${w.id}">भुगतान हुआ</button><button class="button light" data-action="withdraw-review" data-status="rejected" data-id="${w.id}">अस्वीकृत</button></div>` : esc(w.note)]))}</div>`;
  if (tab === 'workers') return `<div class="panel"><h3>वर्कर और पॉपअप संदेश</h3><p class="fineprint">खाली संदेश सेव करने से पॉपअप हट जाएगा।</p>${table(['नाम / मोबाइल','प्लान','बैलेंस','आज सबमिट','संदेश'], data.users.map(u => [esc(`${u.name} · ${u.mobile}`), `${esc(money(u.plan))} ${u.expired ? badge('expired') : ''}`, esc(money(u.balance)), esc(u.submitted_today), `<form class="inline" data-form="notice" data-id="${u.id}"><input name="notice" maxlength="500" value="${esc(u.notice)}" placeholder="संदेश"><button class="button light">सेव</button></form>`]))}</div>`;
  if (tab === 'webinars') return `<div class="columns"><div class="panel"><h3>वेबिनार बनाएँ</h3><form class="form" data-form="webinar"><label>शीर्षक<input name="title" maxlength="120" required></label><label>समय<input type="datetime-local" name="starts_at" required></label><label>HTTPS मीटिंग लिंक<input type="url" name="link" required></label><button class="button primary">वेबिनार बनाएँ</button></form></div><div class="panel"><h3>भुगतान अनुरोध · ₹99</h3>${table(['वर्कर','वेबिनार','स्थिति','कार्रवाई'], data.webinarRequests.map(r => [esc(`${r.name} · ${r.mobile}`), esc(r.title), badge(r.status), r.status === 'pending' ? `<div class="inline"><button class="button primary" data-action="webinar-review" data-status="approved" data-id="${r.id}">पुष्टि</button><button class="button light" data-action="webinar-review" data-status="rejected" data-id="${r.id}">अस्वीकृत</button></div>` : '—']))}</div></div><div class="panel"><h3>वेबिनार सूची</h3>${table(['शीर्षक','समय'], data.webinars.map(w => [esc(w.title),esc(date(w.starts_at))]))}</div>`;
  if (tab === 'ledger') return `<div class="panel"><h3>हाल के लेन-देन</h3><p class="fineprint">आय = रजिस्ट्रेशन, नवीनीकरण और स्वीकृत वेबिनार भुगतान; भुगतान = वास्तव में भुगतान किए गए विथड्रॉल।</p>${table(['तारीख','वर्कर','प्रकार','राशि','विवरण'], data.ledger.map(l => [esc(date(l.created_at)),esc(l.mobile || '—'),esc(l.kind),esc(money(l.amount)),esc(l.note)]))}</div>`;
  return formsAccount();
}
function renderDashboard() {
  const isAdmin = me.role === 'admin';
  const tabs = isAdmin ? [['overview','डैशबोर्ड'],['keys','रजिस्ट्रेशन key'],['tasks','टास्क बनाएँ'],['reviews','टास्क समीक्षा'],['withdrawals','विथड्रॉल'],['workers','वर्कर'],['webinars','वेबिनार'],['ledger','लेखा'],['account','अकाउंट']] : [['overview','मेरे टास्क'],['wallet','वॉलेट'],['webinars','वेबिनार'],['account','अकाउंट']];
  $('#dashboard').innerHTML = `<div class="dash-head"><div><div class="eyebrow">${isAdmin ? 'ADMIN WORKSPACE' : 'WORKER WORKSPACE'}</div><h1>नमस्ते, ${esc(me.name)} 👋</h1><p>${isAdmin ? 'अपनी टीम और गतिविधियों पर नज़र रखें।' : 'आज का काम, आपकी प्रगति।'}</p></div><div class="dash-actions"><button class="button light" data-action="refresh">रीफ़्रेश ↻</button><button class="button light" data-action="logout">लॉगआउट</button></div></div><nav class="dash-nav">${tabs.map(([id,label]) => `<button data-tab="${id}" class="${tab === id ? 'active' : ''}">${label}</button>`).join('')}</nav>${isAdmin ? adminView() : workerView()}`;
}
async function loadDashboard() {
  me = await api('/api/me');
  data = await api(me.role === 'admin' ? '/api/admin' : '/api/worker');
  $('#landing').classList.add('hidden');
  $('#dashboard').classList.remove('hidden');
  renderDashboard();
  if (me.role === 'worker' && me.notice && sessionStorage.getItem('notice') !== `${me.id}:${me.notice}`) {
    $('#notice-text').textContent = me.notice;
    sessionStorage.setItem('notice', `${me.id}:${me.notice}`);
    $('#notice-dialog').showModal();
  }
}
function formObject(form) { return Object.fromEntries(new FormData(form)); }
document.addEventListener('click', async event => {
  const open = event.target.closest('[data-open]');
  if (open) {
    if (open.dataset.open === 'advertiser-login') openAdvertiserAuth('login');
    else openAuth(open.dataset.open);
  }
  if (event.target.closest('#close-auth')) $('#auth-dialog').close();
  if (event.target.closest('#close-advertiser-login')) $('#advertiser-login-dialog').close();
  if (event.target.closest('#login-tab')) openAuth('login');
  if (event.target.closest('#register-tab')) openAuth('register');
  if (event.target.closest('#advertiser-login-tab')) openAdvertiserAuth('login');
  if (event.target.closest('#advertiser-register-tab')) openAdvertiserAuth('register');
  if (event.target.closest('#close-notice, #notice-ok')) $('#notice-dialog').close();
  const tabButton = event.target.closest('[data-tab]');
  if (tabButton) { tab = tabButton.dataset.tab; renderDashboard(); }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  try {
    const { action, id, status } = button.dataset;
    button.disabled = true;
    if (action === 'logout') { await api('/api/logout', 'POST', {}); location.reload(); return; }
    if (action === 'refresh') { await loadDashboard(); toast('Data updated.'); return; }
    if (action === 'webinar-request') await api(`/api/webinars/${id}/request`, 'POST', {});
    if (action === 'delete-task') {
      if (!confirm('इस टास्क को हटाना है?')) { button.disabled = false; return; }
      await api(`/api/admin/tasks/${id}/delete`, 'POST', {});
    }
    if (action === 'review' || action === 'withdraw-review') {
      const note = prompt(status === 'paid' ? 'भुगतान संदर्भ या टिप्पणी (वैकल्पिक):' : 'टिप्पणी (वैकल्पिक):');
      if (note === null) { button.disabled = false; return; }
      await api(`/api/admin/${action === 'review' ? 'submissions' : 'withdrawals'}/${id}`, 'POST', { status, note });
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
    if (form.id === 'login-form') {
      await api('/api/login', 'POST', formObject(form));
      $('#auth-dialog').close(); tab = 'overview'; await loadDashboard();
      return;
    }
    if (form.id === 'register-form') {
      await api('/api/register', 'POST', formObject(form));
      form.reset(); openAuth('login'); toast('ID created successfully. Use the password from our team to login.'); return;
    }
    const type = form.dataset.form, values = formObject(form), id = form.dataset.id;
    if (type === 'password') { await api('/api/password', 'POST', values); toast('Password changed. Please login again.'); setTimeout(() => location.reload(), 1000); return; }
    if (type === 'renew') await api('/api/renew', 'POST', values);
    if (type === 'task') await api(`/api/tasks/${id}/submit`, 'POST', new FormData(form));
    if (type === 'withdraw') await api('/api/withdrawals', 'POST', values);
    if (type === 'key') {
      const result = await api('/api/admin/keys', 'POST', values);
      $('#key-result').innerHTML = `<div class="panel"><h3>इसे अभी सुरक्षित रूप से साझा करें</h3><div class="key-result">शुल्क: ${esc(money(result.amount))}\nKey: ${esc(result.key)}${result.password ? `\nपासवर्ड: ${esc(result.password)}` : ''}</div><p class="fineprint">Key और पासवर्ड दोबारा नहीं दिखेंगे। इन्हें केवल संबंधित ग्राहक को भेजें।</p></div>`;
      return;
    }
    if (type === 'create-task') { values.screenshot = values.screenshot === 'true'; await api('/api/admin/tasks', 'POST', values); }
    if (type === 'notice') await api(`/api/admin/users/${id}/notice`, 'POST', values);
    if (type === 'webinar') { values.starts_at = new Date(values.starts_at).toISOString(); await api('/api/admin/webinars', 'POST', values); }
    await loadDashboard();
    toast('Saved successfully.');
  } catch (error) {
    if (form.closest('#auth-dialog')) $('#auth-error').textContent = error.message;
    else toast(error.message);
  } finally { if (submit) submit.disabled = false; }
});
async function init() {
  try {
    config = await api('/api/config');
    renderPlans();
    try { await loadDashboard(); } catch (error) { if (error.message !== 'कृपया लॉगिन करें।') throw error; }
  } catch (error) { toast(error.message); }
}

// Floating Buttons Functionality
function setupFloatingButtons() {
  const whatsappBtn = $('#whatsapp-btn');
  const whatsappPopup = $('#whatsapp-popup');
  const closePopup = $('#close-whatsapp-popup');
  const sendWhatsappBtn = $('#send-whatsapp');
  
  if (!whatsappBtn) return;
  
  whatsappBtn.addEventListener('click', () => {
    whatsappPopup.classList.toggle('show');
  });
  
  closePopup.addEventListener('click', () => {
    whatsappPopup.classList.remove('show');
  });
  
  sendWhatsappBtn.addEventListener('click', () => {
    if (config.whatsapp) {
      const message = "Hello, I'm interested in earning through social media tasks on WorkNest. Can you help me get started?";
      window.open(`https://wa.me/${config.whatsapp}?text=${encodeURIComponent(message)}`, '_blank');
      whatsappPopup.classList.remove('show');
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

init();
setupFloatingButtons();
