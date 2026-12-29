'use strict';

const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createMongoStore } = require('./database');

const defaultWhatsAppNumber = '916269065434';
const persistentSessionMs = 10 * 365 * 86400000;
const withdrawalWorkingDays = 2;
const defaultCoinPrice = 21;
const maximumCoinPrice = 1000000;
const advertiserAdPrice = 199;
const coinPriceValue = settings => Number.isSafeInteger(settings?.coin_price) && settings.coin_price > 0
  ? settings.coin_price
  : defaultCoinPrice;
async function currentCoinPrice(store) {
  return coinPriceValue(await store.findOne('site_settings', { id: 1 }));
}
async function coinPriceInfo(store) {
  const date = today();
  const [price, todayHistory, previousHistory] = await Promise.all([
    currentCoinPrice(store),
    store.find('coin_price_history', { date }, { sort: { id: 1 }, limit: 1 }),
    store.find('coin_price_history', { date: { $lt: date } }, { sort: { id: -1 }, limit: 1 })
  ]);
  const referencePrice = todayHistory[0]?.price ?? previousHistory[0]?.price ?? price;
  const dailyChange = price - referencePrice;
  const dailyChangePercent = referencePrice > 0
    ? Number((dailyChange / referencePrice * 100).toFixed(2))
    : 0;
  return { price, dailyChange, dailyChangePercent };
}
const plans = [
  { price: 999, tasks: 2, daily: 20 },
  { price: 1999, tasks: 3, daily: 40 },
  { price: 4999, tasks: 5, daily: 100 },
  { price: 9999, tasks: 7, daily: 200 },
  { price: 19999, tasks: 10, daily: 400 },
  { price: 49999, tasks: 20, daily: 1000 }
];
// Free member IDs are created by the admin only; they get real, paid tasks and can upgrade with a plan key.
const freePlan = { price: 0, tasks: 1, daily: 10 };
const defaultSiteSettings = {
  founderName: '', legalEntity: '', registrationType: '', registrationNumber: '',
  officeAddress: '13 Stamford Road, Singapore 178905',
  phone: '', email: '', socialInstagram: '', socialFacebook: '', socialYoutube: '',
  socialLinkedin: '', socialX: '', trainingDescription: 'The enrollment fee covers a PDF learning guide and an online training class. Task rewards are separate and are credited only after completed tasks are approved. Task availability and earnings are not guaranteed.',
  trainingGuideUrl: '', trainingClassUrl: '', privacyPolicy: '', terms: '', refundPolicy: '',
  faqSafety: 'The enrollment fee covers the PDF guide and online training class. Task rewards are separate and credited only after completed tasks are approved; task availability and earnings are not guaranteed. Review the published policies before joining, and never share your password, OTP or payment PIN.',
  faqPayout: `Approved withdrawal requests are processed within ${withdrawalWorkingDays} working days. The minimum withdrawal request is ₹1,000. Keep your UPI or bank details accurate and check the Wallet for status.`,
  faqEarnings: 'Published plan limits range from up to ₹20/day on the ₹999 plan to up to ₹1,000/day on the ₹49,999 plan. These are maximums, not guaranteed income: only approved tasks are credited and task availability can vary.',
  faqJoiningFee: 'The joining fee pays for the learning package: a PDF guide and an online training class. Task rewards are separate and are credited only after you complete assigned tasks and they are approved. The fee does not guarantee tasks or income.'
};
const siteSettingLimits = {
  founderName: 120, legalEntity: 200, registrationType: 80, registrationNumber: 120, officeAddress: 1000,
  phone: 40, email: 254, socialInstagram: 2048,
  socialFacebook: 2048, socialYoutube: 2048, socialLinkedin: 2048, socialX: 2048,
  trainingDescription: 2000, trainingGuideUrl: 2048, trainingClassUrl: 2048,
  privacyPolicy: 20000, terms: 20000, refundPolicy: 20000,
  faqSafety: 2000, faqPayout: 2000, faqEarnings: 2000, faqJoiningFee: 2000
};
const socialFields = ['socialInstagram', 'socialFacebook', 'socialYoutube', 'socialLinkedin', 'socialX'];
const trainingUrlFields = ['trainingGuideUrl', 'trainingClassUrl'];
const socialHosts = {
  socialInstagram: ['instagram.com'], socialFacebook: ['facebook.com', 'fb.com'],
  socialYoutube: ['youtube.com', 'youtu.be'], socialLinkedin: ['linkedin.com'],
  socialX: ['x.com', 'twitter.com']
};
function cleanSiteSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const settings = {};
  for (const [field, max] of Object.entries(siteSettingLimits)) {
    const value = input[field];
    if (typeof value !== 'string' || value.length > max) return null;
    settings[field] = value.trim();
  }
  for (const field of socialFields) {
    if (!settings[field]) continue;
    let url;
    try { url = new URL(settings[field]); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (!socialHosts[field].some(domain => host === domain || host.endsWith(`.${domain}`))) return null;
    settings[field] = url.href;
  }
  for (const field of trainingUrlFields) {
    if (!settings[field]) continue;
    let url;
    try { url = new URL(settings[field]); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    settings[field] = url.href;
  }
  if (settings.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(settings.email)) return null;
  return settings;
}
function siteSettingsValues(record = {}) {
  const values = { ...defaultSiteSettings };
  for (const field of Object.keys(siteSettingLimits)) {
    if (typeof record[field] === 'string') values[field] = record[field];
  }
  values.faqPayout = values.faqPayout.replace(/\b\d+\s+working days\b/gi, `${withdrawalWorkingDays} working days`);
  return values;
}
function publicSiteSettings(record = {}) {
  const settings = siteSettingsValues(record);
  delete settings.trainingGuideUrl;
  delete settings.trainingClassUrl;
  return settings;
}
const planFor = price => plans.find(plan => plan.price === Number(price));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const token = () => crypto.randomBytes(24).toString('base64url');
function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function passwordMatches(password, stored) {
  if (typeof stored !== 'string') return false;
  const [salt, digest] = stored.split(':');
  if (!salt || !digest) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(digest, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}
function temporaryPassword() {
  const pools = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*()-_=+[]{}'];
  const all = pools.join('');
  const characters = pools.map(pool => pool[crypto.randomInt(pool.length)]);
  while (characters.length < 16) characters.push(all[crypto.randomInt(all.length)]);
  for (let index = characters.length - 1; index > 0; index--) {
    const swap = crypto.randomInt(index + 1);
    [characters[index], characters[swap]] = [characters[swap], characters[index]];
  }
  return characters.join('');
}
const now = () => new Date().toISOString();
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const expired = user => user.plan !== freePlan.price && Date.now() - Date.parse(user.last_activity) >= 10 * 86400000;
const text = (value, max = 500) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const integer = value => Number.isSafeInteger(Number(value));
const strongWorkerPassword = value => typeof value === 'string' && value.length >= 8 && value.length <= 200
  && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9\s]/.test(value);
async function creditReferralCommissions(tx, ref, planPrice, mobile, created) {
  const commission = Math.round(planPrice * 0.05);
  await tx.updateOne('users', { id: ref.id }, { $inc: { balance: commission } });
  await tx.insert('ledger', { user_id: ref.id, kind: 'referral', amount: commission * 100, note: `Referral: ${mobile}`, created_at: created });
  if (!ref.referred_by) return;
  const grandReferrer = await tx.findOne('users', { id: ref.referred_by, role: 'worker' });
  if (!grandReferrer) return;
  const secondLevelCommission = Math.round(planPrice * 0.005);
  await tx.updateOne('users', { id: grandReferrer.id }, { $inc: { balance: secondLevelCommission } });
  await tx.insert('ledger', {
    user_id: grandReferrer.id, kind: 'referral', amount: secondLevelCommission * 100,
    note: `Second-level referral: ${mobile}`, created_at: created
  });
}
function chatAnswer(message) {
  const lower = message.toLowerCase()
    .replace(/[?!.।]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/joining fee|plan fee|course|training|pdf guide|online class|learning material/.test(lower)) {
    const feePlan = plans.find(({ price }) => new RegExp(`(^|[^0-9])${price}([^0-9]|$)`).test(lower));
    const fee = feePlan ? `₹${feePlan.price.toLocaleString('en-IN')} plan ka joining fee` : 'Plan ka joining fee';
    return `${fee} learning package ke liye hai: PDF guide aur online training class. Task rewards is fee se alag hain; assigned tasks complete aur approve hone par hi reward milta hai. Tasks ya income guaranteed nahi hain.`;
  }

  if (/(^|[^0-9])49999([^0-9]|$)/.test(lower))
    return `₹49,999 plan me daily 20 tasks milte hain aur maximum earning ₹1,000/day hoti hai. Approved withdrawal requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;
  if (/(^|[^0-9])19999([^0-9]|$)/.test(lower))
    return `₹19,999 plan me daily 10 tasks milte hain aur maximum earning ₹400/day hoti hai. Approved withdrawal requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;
  if (/(^|[^0-9])9999([^0-9]|$)/.test(lower))
    return `₹9,999 plan me daily 7 tasks milte hain aur maximum earning ₹200/day hoti hai. Approved withdrawal requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;
  if (/(^|[^0-9])4999([^0-9]|$)/.test(lower))
    return `₹4,999 plan me daily 5 tasks milte hain aur maximum earning ₹100/day hoti hai. Approved withdrawal requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;
  if (/(^|[^0-9])1999([^0-9]|$)/.test(lower))
    return `₹1,999 plan me daily 3 tasks milte hain aur maximum earning ₹40/day hoti hai. Approved withdrawal requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;
  if (/(^|[^0-9])999([^0-9]|$)/.test(lower))
    return `₹999 plan me daily 2 tasks milte hain aur maximum earning ₹20/day hoti hai. ₹999 plan me har task ₹10 tak ho sakta hai aur approved withdrawal requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;

  if (/nice (website|app)|good (website|app)|great (website|app)|bahut (badhiya|accha|achha)|website (mast|badiya|accha|achha|sundar)/.test(lower))
    return 'Website pasand karne ke liye thank you. Agar plans, tasks, earning, withdrawal ya referral me koi help chahiye, woh pooch sakte hain.';
  if (/mera withdrawal|withdrawal (aa|mil|received|status)|paisa (aa|mil)|payment (aa|mil)|payout (aa|mil|status)/.test(lower))
    return 'Aapke withdrawal ka status Wallet section ki Withdrawal history me dikhega. Pending matlab review me hai, Paid matlab payment mark kiya gaya hai, aur Rejected matlab amount balance me wapas aa gaya hai.';
  if (/minimum withdraw|min withdrawal|withdraw|payout|paisa nikal|payment kaise/.test(lower))
    return `Minimum withdrawal ₹1,000 hai. Wallet me UPI ya bank details daalkar request bhejein. Request bhejte hi amount balance se reserve hota hai aur decline hone par wapas aa jata hai. Approved requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;
  if (/balance|available amount|earnings|earning history|kitna paisa|mera amount/.test(lower))
    return 'Aapka available balance worker dashboard aur Wallet section me dikhta hai. Approved task reward aur referral commission balance me credit hote hain. Withdrawal reserved hone par balance se minus ho jata hai.';
  if (/referral|referal|refer code|commission/.test(lower))
    return 'Direct referral par plan fee ka 5% milta hai, rounded nearest rupee. Agar aapke direct referral ne kisi aur ko referral code se register karaya ho, to aapko us plan fee ka 0.5% milta hai.';
  if (/inactive|deactivate|renew|renewal|10 din|expire/.test(lower))
    return 'Agar 10 consecutive 24-hour periods me koi task approve na ho to account inactive ho sakta hai. Account dobara activate karna aapki choice hai; renewal charge plan price ka 30% hai. Ye alag deactivation penalty nahi hai.';
  if (/forgot password|password bhool|reset password|password reset|naya password/.test(lower))
    return 'Login popup me “Forgot password?” par click karke registered 10-digit mobile number submit karein. No automated OTP hai. Support verify karke admin se temporary password dilwaye ga; login ke baad password change zaroor karein.';
  if (/advertiser.*(key|register)|key.*advertiser|advertis/.test(lower))
    return 'Advertiser registration ke liye payment WhatsApp par confirm karayein; admin payment verify karke unique one-time registration key dega. Ad wallet me balance jodne ke liye bhi payment verify hone ke baad admin se one-time balance key lein. Har approved ad ₹199 me 24 hours chalega aur amount advertiser balance se deduct hoga.';
  if (/registration key|register key|key kase|key kaise|key mil|key purchase|key lena|key kharid|key chahiye|to inke kaise lu|inke kaise lu|inko kaise lu|plan.*(key|key.*plan)|plan.*(kaise|kahan|kahan se)|kaise (lu|lunga|khareed|purchase|buy)|kahan se lu|kahan se mile/.test(lower))
    return 'Registration key lene ke liye apni plan card par “Contact for Plan” button par click karein; WhatsApp chat open hoga. Wahan support se bat karein aur payment confirm karne ke baad registration key purchase kar sakte hain. Agar instant reply na aaye, thodi der wait karein—support key purchase ke liye reply karega.';
  if (/password|login|account|register|registration|key|id ban/.test(lower))
    return 'Registration ke liye name, 10-digit mobile number, valid registration key aur strong password chahiye. Worker password minimum 8 characters, uppercase, lowercase, number aur symbol ke saath hona chahiye.';
  if (/same day|today|aj ka task|task date|screenshot|proof/.test(lower))
    return 'Tasks sirf current India date ke liye submit ho sakte hain. Agar task me screenshot required hai to image upload hona zaroori hai. PNG, JPEG ya WebP accepted hai.';
  if (/task|work|submit|approved|approval|reject|rejected|reward/.test(lower))
    return 'Daily tasks worker dashboard se open aur submit karein. Reward tabhi credit hota hai jab admin submission approve kare. Rejected submission resubmit nahi ho sakti.';
  if (/webinar|meeting|session|99/.test(lower))
    return 'Webinar payment ₹99 hai. WhatsApp par payment pehle karein, phir dashboard se payment confirmation request submit karein. Admin approval ke baad webinar link aapke dashboard me dikhega.';
  if (/sponsored|campaign|199/.test(lower))
    return 'Advertiser ad ₹199 me 24 hours chalega, aur approval ke baad amount advertiser ad-wallet balance se deduct hota hai.';
  if (/block|deleted account|remove account|session|logout|logged/.test(lower))
    return 'Admin worker ko block ya remove kar sakta hai. Blocked/deleted account ki current sessions revoke hoti hain. Financial aur task history safe rakhi ja sakti hai.';
  if (/plan|price|fees|fee|package|rate/.test(lower))
    return `Plans ₹999, ₹1,999, ₹4,999, ₹9,999, ₹19,999 aur ₹49,999 hain. Daily task count aur maximum earning limit plan ke hisaab se alag hai. Approved withdrawal requests ${withdrawalWorkingDays} working days ke andar process hoti hain.`;
  if (/hello|hi|namaste|namaskar|hey|hii|hlo|sup/.test(lower))
    return 'Namaste! Main plans, registration, tasks, earnings, withdrawal, referral, password reset, webinar aur advertising ke baare me jaankari de sakta hoon.';
  if (/thank|thanks|dhanyavad|shukriya/.test(lower))
    return 'Aapka welcome hai. Aur kisi topic ke liye pooch sakte hain.';
  return 'Aap kis topic par jaankari chahte hain: plan price, daily earning, registration, task submit, screenshot, balance, withdrawal, referral, password reset, account renewal, webinar, ya advertising?';
}
const byIdDesc = { id: -1 };
const byIdAsc = { id: 1 };
const monthKey = date => date.slice(0, 7);
function csvCell(value) {
  const field = String(value ?? '');
  const safe = /^[\s]*[=+\-@]/.test(field) ? `'${field}` : field;
  return `"${safe.replace(/"/g, '""')}"`;
}
function withinLast(date, amount, unit) {
  const current = new Date();
  const cutoff = new Date(current);
  if (unit === 'days') cutoff.setDate(cutoff.getDate() - amount);
  else cutoff.setMonth(cutoff.getMonth() - amount);
  return Date.parse(date) >= cutoff.getTime();
}
function sortedByDate(rows, field, direction = -1) {
  return rows.sort((a, b) => String(a[field]).localeCompare(String(b[field])) * direction);
}

async function createApp(options = {}) {
  const production = process.env.NODE_ENV === 'production';
  const dir = options.uploadDir || process.env.UPLOAD_DIR
    || (production && fs.existsSync('/var/data') ? '/var/data' : path.join(__dirname, 'uploads'));
  const origin = options.origin || process.env.APP_ORIGIN;
  const whatsapp = options.whatsapp || process.env.WHATSAPP_NUMBER || defaultWhatsAppNumber;
  if (production && (!origin || !/^https:\/\//.test(origin))) throw new Error('Production requires an HTTPS APP_ORIGIN.');
  if (whatsapp && !/^[1-9]\d{9,14}$/.test(whatsapp)) throw new Error('WHATSAPP_NUMBER must include country code and digits only.');
  fs.mkdirSync(dir, { recursive: true });
  const db = options.db || await createMongoStore(options.mongoUri || process.env.MONGODB_URI, options.mongoDatabase || process.env.MONGODB_DATABASE || 'worknest');
  const adminMobile = options.adminMobile || process.env.ADMIN_MOBILE;
  const adminPassword = options.adminPassword || process.env.ADMIN_PASSWORD;
  if (!await db.findOne('users', { role: 'admin' })) {
    if (!/^\d{10}$/.test(adminMobile || '') || !adminPassword || adminPassword.length < 12) {
      await db.close();
      throw new Error('Set ADMIN_MOBILE (10 digits) and ADMIN_PASSWORD (at least 12 characters) for the first startup.');
    }
    await db.insert('users', {
      mobile: adminMobile, name: 'Admin', password: passwordHash(adminPassword), role: 'admin',
      last_activity: now(), created_at: now()
    });
  }
  if (!await db.findOne('coin_price_history', {})) {
    const price = await currentCoinPrice(db);
    await db.insert('coin_price_history', { price, date: today(), created_at: now(), created_by: null });
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'"], scriptSrc: ["'self'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"] } } }));
  app.use(express.json({ limit: '160kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use((req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const requestOrigin = req.get('origin');
      const expected = origin || `${req.protocol}://${req.get('host')}`;
      if (requestOrigin !== expected) return res.status(403).json({ error: 'Invalid request origin.' });
    }
    next();
  });
  function createRateLimit(max) {
    const attempts = new Map();
    return (req, res, next) => {
      // Render's proxy hides the visitor address from req.ip; Cloudflare, in front of Render, sets this header itself.
      const key = (process.env.RENDER && req.get('cf-connecting-ip')) || req.ip;
      const current = attempts.get(key);
      if (!current || current.until < Date.now()) {
        for (const [oldKey, entry] of attempts) if (entry.until < Date.now()) attempts.delete(oldKey);
        attempts.set(key, { count: 1, until: Date.now() + 15 * 60000 });
      } else if (++current.count > max) return res.status(429).json({ error: 'Too many attempts. Please try again in 15 minutes.' });
      next();
    };
  }
  const rateLimit = createRateLimit(30);
  // Generous, because many mobile visitors can share one address.
  const chatStartLimit = createRateLimit(30);
  const chatMessageLimit = createRateLimit(150);
  async function auth(req, res, next) {
    const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('session='));
    const session = cookie && cookie.slice(8);
    const record = session && await db.findOne('sessions', { token: hash(session), $or: [{ expires: { $exists: false } }, { expires: { $gt: now() } }] });
    let user = record && (record.user_id < 0
      ? await db.findOne('advertisers', { id: -record.user_id, status: 'verified' })
      : await db.findOne('users', { id: record.user_id }));
    if (user && record.user_id < 0) user = { ...user, advertiser_id: user.id, id: record.user_id, role: 'advertiser' };
    if (!user || (user.role === 'worker' && (user.blocked || user.deleted_at))) return res.status(401).json({ error: 'Please log in.' });
    if (user.role === 'worker' && !Number.isSafeInteger(user.coin_balance)) {
      const initialized = await db.updateOne('users', { id: user.id, coin_balance: { $exists: false } }, { $set: { coin_balance: 0 } });
      user.coin_balance = initialized.matchedCount ? 0 : (await db.findOne('users', { id: user.id }))?.coin_balance || 0;
    }
    if (record.expires) await db.updateOne('sessions', { token: hash(session) }, { $set: { expires: new Date(Date.now() + persistentSessionMs).toISOString() } });
    sessionCookie(res, session);
    if (user.role === 'worker' && user.must_change_password && !['/api/me', '/api/password', '/api/logout'].includes(req.path)) {
      return res.status(403).json({ error: 'Change your temporary password before continuing.' });
    }
    req.user = user;
    next();
  }
  function admin(req, res, next) {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access only.' });
    next();
  }
  function worker(req, res, next) {
    if (req.user.role !== 'worker') return res.status(403).json({ error: 'Worker access only.' });
    next();
  }
  function active(req, res, next) {
    if (expired(req.user)) return res.status(403).json({ error: 'Your account is inactive. Please renew it.' });
    next();
  }
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
  const sessionCookie = (res, raw) => res.cookie('session', raw, { httpOnly: true, secure: production, sameSite: 'strict', maxAge: persistentSessionMs, path: '/' });
  app.get('/api/config', async (req, res) => {
    const coin = await coinPriceInfo(db);
    res.json({
      plans, freePlan, whatsapp, withdrawalWorkingDays, coinPrice: coin.price,
      coinPriceChange: coin.dailyChange, coinPriceChangePercent: coin.dailyChangePercent,
      payoutNotice: (await db.count('withdrawal_complaints', { status: 'verified' })) > 0
    });
  });
  app.get('/api/public/site', async (req, res) => {
    const savedSettings = await db.findOne('site_settings', { id: 1 });
    const settings = publicSiteSettings(savedSettings || {});
    const [reviews, proofs, verifiedPayoutComplaints] = await Promise.all([
      db.find('customer_reviews', { status: 'published' }, { sort: { created_at: -1 }, limit: 100 }),
      db.find('payout_proofs', {}, { sort: { paid_at: -1 }, limit: 100 }),
      db.count('withdrawal_complaints', { status: 'verified' })
    ]);
    res.json({
      settings,
      payoutNotice: verifiedPayoutComplaints > 0,
      faqs: [
        { question: 'Kya ye safe hai?', answer: settings.faqSafety },
        { question: 'Payout kitne din mein milta hai?', answer: settings.faqPayout },
        { question: 'Kitna kama sakte hain?', answer: settings.faqEarnings },
        { question: 'Joining fee kis cheez ke liye hai?', answer: settings.faqJoiningFee }
      ],
      reviews: reviews.map(({ id, rating, comment, created_at }) => ({
        id, rating, comment, created_at, displayName: 'Verified customer'
      })),
      payouts: proofs.map(({ id, amount, paid_at, transaction_id }) => ({
        id, amount, paid_at, transactionTail: String(transaction_id).slice(-4)
      }))
    });
  });
  app.get('/api/jobs', async (req, res) => {
    const jobs = await db.find('jobs', { status: 'open' }, { sort: { id: -1 }, limit: 100 });
    res.json({
      jobs: jobs.map(({ id, title, description, plan, pay_amount, payment_timing, created_at }) => ({
        id, title, description, plan, pay_amount, payment_timing, created_at
      }))
    });
  });
  app.post('/api/jobs/:id/apply', auth, worker, async (req, res) => {
    const jobId = Number(req.params.id);
    if (!Number.isSafeInteger(jobId) || jobId < 1) return res.status(404).json({ error: 'Job opportunity not found.' });
    const result = await db.transaction(async tx => {
      const job = await tx.findOne('jobs', { id: jobId, status: 'open' });
      if (!job) return { status: 404, error: 'This job is no longer open.' };
      if (job.plan !== req.user.plan) return { status: 403, error: `This opportunity is only for the ₹${Number(job.plan).toLocaleString('en-IN')} plan.` };
      if (await tx.findOne('job_applications', { job_id: job.id, user_id: req.user.id })) {
        return { status: 409, error: 'You have already applied for this opportunity.' };
      }
      const application = await tx.insert('job_applications', {
        job_id: job.id, user_id: req.user.id, job_title: job.title,
        job_description: job.description, job_plan: job.plan,
        job_pay_amount: job.pay_amount, job_payment_timing: job.payment_timing,
        status: 'applied', created_at: now()
      });
      return { applicationId: application.id };
    }).catch(error => {
      if (error?.code === 11000) return { status: 409, error: 'You have already applied for this opportunity.' };
      throw error;
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ ok: true, applicationId: result.applicationId });
  });

  app.post('/api/login', rateLimit, async (req, res) => {
    const { mobile, password } = req.body;
    const user = typeof mobile === 'string' && await db.findOne('users', { mobile, role: 'worker', blocked: { $ne: true }, deleted_at: { $exists: false } });
    if (!user || typeof password !== 'string' || password.length > 200 || !passwordMatches(password, user.password)) return res.status(401).json({ error: 'Mobile number or password is incorrect.' });
    const raw = token();
    await db.insert('sessions', { token: hash(raw), user_id: user.id });
    sessionCookie(res, raw);
    res.json({ role: 'worker' });
  });
  app.post('/api/password-reset-requests', rateLimit, async (req, res) => {
    const mobile = typeof req.body.mobile === 'string' ? req.body.mobile.trim() : '';
    if (!/^\d{10}$/.test(mobile)) return res.status(400).json({ error: 'Enter your registered 10-digit mobile number.' });
    const user = await db.findOne('users', { mobile, role: 'worker', deleted_at: { $exists: false } });
    if (user && !await db.findOne('password_reset_requests', { user_id: user.id, status: 'pending' })) {
      await db.insert('password_reset_requests', {
        user_id: user.id, name: user.name, mobile: user.mobile, status: 'pending', created_at: now()
      });
    }
    res.json({
      ok: true,
      message: 'If an account exists for this number, support will verify the request and contact you on WhatsApp.'
    });
  });
  app.post('/api/admin/login', rateLimit, async (req, res) => {
    const { mobile, password } = req.body;
    const user = typeof mobile === 'string' && await db.findOne('users', { mobile, role: 'admin' });
    if (!user || typeof password !== 'string' || password.length > 200 || !passwordMatches(password, user.password)) {
      return res.status(401).json({ error: 'Admin mobile number or password is incorrect.' });
    }
    const raw = token();
    await db.insert('sessions', { token: hash(raw), user_id: user.id });
    sessionCookie(res, raw);
    res.json({ role: 'admin' });
  });
  app.post('/api/register', rateLimit, async (req, res) => {
    const { mobile, name, key, password, referral } = req.body;
    if (!/^\d{10}$/.test(mobile || '') || !text(name, 100) || !text(key, 100) || !strongWorkerPassword(password) || (referral && !text(referral, 100))) return res.status(400).json({ error: 'Use a valid name, mobile number, registration key, and a password of at least 8 characters with uppercase, lowercase, a number, and a symbol.' });
    if (await db.findOne('users', { mobile })) return res.status(409).json({ error: 'This mobile number is already registered.' });
    const result = await db.transaction(async tx => {
      const registrationKey = await tx.findOne('registration_keys', { key_hash: hash(key.trim()), kind: 'registration', used_at: { $exists: false } });
      if (!registrationKey) return { error: 'The key is invalid or has already been used.' };
      const ref = referral ? await tx.findOne('users', { referral_code: referral.trim(), role: 'worker' }) : null;
      if (referral && !ref) return { error: 'The referral code is invalid.' };
      const created = now();
      const consumedKey = await tx.updateOne('registration_keys', {
        id: registrationKey.id, kind: 'registration', used_at: { $exists: false }
      }, { $set: { used_at: created } });
      if (!consumedKey.matchedCount) return { error: 'The key is invalid or has already been used.' };
      const user = await tx.insert('users', {
        mobile, name: name.trim(), password: passwordHash(password), role: 'worker', plan: registrationKey.plan, balance: 0, coin_balance: 0,
        referral_code: crypto.randomBytes(6).toString('hex').toUpperCase(), referred_by: ref ? ref.id : null,
        last_activity: created, notice: '', blocked: false, created_at: created
      });
      await tx.updateOne('registration_keys', { id: registrationKey.id }, { $set: { user_id: user.id } });
      await tx.insert('ledger', { user_id: user.id, kind: 'income', amount: registrationKey.plan * 100, note: 'Plan registration', created_at: created });
      if (ref) await creditReferralCommissions(tx, ref, registrationKey.plan, mobile, created);
      return { ok: true };
    });
    if (result.error) return res.status(400).json(result);
    res.json(result);
  });
  app.post('/api/logout', auth, async (req, res) => {
    const raw = req.headers.cookie.split(';').map(value => value.trim()).find(value => value.startsWith('session=')).slice(8);
    await db.deleteOne('sessions', { token: hash(raw) });
    res.clearCookie('session', { path: '/' });
    res.json({ ok: true });
  });
  app.post('/api/advertiser/login', rateLimit, async (req, res) => {
    const { email, password } = req.body;
    const login = typeof email === 'string' ? email.trim() : '';
    const advertiser = login && await db.findOne('advertisers', { $or: [{ email: login.toLowerCase() }, { business_name: login }] });
    if (!advertiser || typeof password !== 'string' || password.length > 200 || !passwordMatches(password, advertiser.password)) return res.status(401).json({ error: 'Email or password is incorrect.' });
    if (advertiser.status !== 'verified') return res.status(403).json({ error: 'Your account is pending verification. Please contact support.' });
    const raw = token();
    await db.insert('sessions', { token: hash(raw), user_id: -advertiser.id });
    sessionCookie(res, raw);
    res.json({ role: 'advertiser' });
  });
  app.post('/api/advertiser/register', rateLimit, async (req, res) => {
    const { business_name, email, phone, password, key } = req.body;
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!text(business_name, 100) || !text(normalizedEmail, 100) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || !/^\d{10}$/.test(phone || '') || !strongWorkerPassword(password) || !text(key, 100)) return res.status(400).json({ error: 'Enter a valid business name, email, 10-digit phone, strong password, and advertiser registration key.' });
    if (await db.findOne('advertisers', { email: normalizedEmail })) return res.status(409).json({ error: 'This email is already registered.' });
    let result;
    try {
      result = await db.transaction(async tx => {
        const registrationKey = await tx.findOne('advertiser_registration_keys', {
          key_hash: hash(key.trim()), used_at: { $exists: false }
        });
        if (!registrationKey) return { error: 'The advertiser key is invalid or has already been used.' };
        const created = now();
        const consumedKey = await tx.updateOne('advertiser_registration_keys', {
          id: registrationKey.id, used_at: { $exists: false }
        }, { $set: { used_at: created } });
        if (!consumedKey.matchedCount) return { error: 'The advertiser key is invalid or has already been used.' };
        const advertiser = await tx.insert('advertisers', {
          email: normalizedEmail, business_name: business_name.trim(), phone,
          password: passwordHash(password), created_at: created, status: 'verified', balance: 0
        });
        await tx.updateOne('advertiser_registration_keys', { id: registrationKey.id }, {
          $set: { advertiser_id: advertiser.id }
        });
        return { ok: true };
      });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ error: 'This email is already registered.' });
      throw error;
    }
    if (result.error) return res.status(400).json(result);
    res.json({ ok: true, message: 'Advertiser account created with the verified one-time key. Use a wallet balance key to add ad funds.' });
  });
  app.post('/api/password', auth, async (req, res) => {
    const { current, password } = req.body;
    const validNewPassword = req.user.role === 'worker' ? strongWorkerPassword(password) : typeof password === 'string' && password.length >= 12 && password.length <= 200;
    if (typeof current !== 'string' || current.length > 200 || !passwordMatches(current, req.user.password) || !validNewPassword) {
      const requirement = req.user.role === 'worker' ? 'a password with at least 8 characters, uppercase, lowercase, a number, and a symbol.' : 'a password with at least 12 characters.';
      return res.status(400).json({ error: `Enter the correct current password and ${requirement}` });
    }
    await db.transaction(async tx => {
      if (req.user.role === 'advertiser') {
        await tx.updateOne('advertisers', { id: req.user.advertiser_id }, { $set: { password: passwordHash(password) } });
      } else {
        await tx.updateOne('users', { id: req.user.id }, { $set: { password: passwordHash(password), must_change_password: false } });
      }
      await tx.deleteMany('sessions', { user_id: req.user.id });
    });
    res.clearCookie('session', { path: '/' });
    res.json({ ok: true });
  });
  app.get('/api/me', auth, (req, res) => {
    if (req.user.role === 'advertiser') {
      return res.json({ id: req.user.advertiser_id, role: 'advertiser', name: req.user.business_name, email: req.user.email });
    }
    const { id, mobile, name, role, plan, balance, referral_code, last_activity, notice, must_change_password } = req.user;
    res.json({ id, mobile, name, role, plan, balance, referral_code, last_activity, notice, must_change_password: Boolean(must_change_password), expired: role === 'worker' && expired(req.user) });
  });
  app.get('/api/worker', auth, worker, async (req, res) => {
    const user = req.user;
    const tasks = await db.find('tasks', { plan: user.plan, date: today() }, { sort: byIdAsc });
    const submissions = await db.find('submissions', { user_id: user.id });
    const submissionByTask = new Map(submissions.map(submission => [submission.task_id, submission]));
    const ledger = await db.find('ledger', { user_id: user.id, kind: { $ne: 'income' } }, { sort: byIdDesc, limit: 100 });
    const withdrawals = await db.find('withdrawals', { user_id: user.id }, { sort: byIdDesc, limit: 100 });
    const withdrawalComplaints = await db.find('withdrawal_complaints', { user_id: user.id });
    const complaintByWithdrawal = new Map(withdrawalComplaints.map(complaint => [complaint.withdrawal_id, complaint]));
    const customerReviews = await db.find('customer_reviews', { user_id: user.id });
    const publishedReviews = customerReviews.filter(review =>
      review.status === 'published' || (review.status === 'hidden' && review.removed_by !== review.user_id)
    );
    const reviewByWithdrawal = new Map(customerReviews
      .filter(review => review.status === 'published')
      .map(review => [review.withdrawal_id, review]));
    const reviewedWithdrawalIds = new Set(publishedReviews.map(review => review.withdrawal_id));
    const referrals = await db.find('users', { referred_by: user.id }, { sort: byIdDesc });
    const webinars = await db.find('webinars', {}, { sort: { starts_at: -1 } });
    const webinarRequests = await db.find('webinar_requests', { user_id: user.id });
    const campaigns = (await db.find('advertiser_campaigns', { status: 'active', ends_at: { $gt: now() } }, { sort: { started_at: -1 } }))
      .map(({ id, business_name, headline, message, link, started_at, ends_at }) => ({ id, business_name, headline, message, link, started_at, ends_at }));
    const jobs = await db.find('jobs', {}, { sort: { id: -1 }, limit: 500 });
    const jobApplications = await db.find('job_applications', { user_id: user.id });
    const applicationsByJob = new Map(jobApplications.map(application => [application.job_id, application]));
    const relevantJobs = jobs.filter(job => job.plan === user.plan || applicationsByJob.has(job.id));
    const siteSettings = siteSettingsValues(await db.findOne('site_settings', { id: 1 }) || {});
    const requestByWebinar = new Map(webinarRequests.map(request => [request.webinar_id, request]));
    res.json({
      tasks: tasks.map(task => {
        const submission = submissionByTask.get(task.id);
        return { ...task, submission_id: submission?.id ?? null, status: submission?.status ?? null, note: submission?.note ?? null };
      }),
      ledger: ledger.map(item => ({ kind: item.kind, amount: item.amount / 100, note: item.note, created_at: item.created_at })),
      withdrawals: withdrawals.map(({ id, amount, method, status, note, created_at }) => ({
        id, amount, method, status, note, created_at,
        review_pending: status === 'paid' && !reviewedWithdrawalIds.has(id),
        complaint: complaintByWithdrawal.has(id) ? {
          status: complaintByWithdrawal.get(id).status,
          message: complaintByWithdrawal.get(id).message,
          created_at: complaintByWithdrawal.get(id).created_at
        } : null,
        review: reviewByWithdrawal.has(id) ? {
          id: reviewByWithdrawal.get(id).id,
          rating: reviewByWithdrawal.get(id).rating,
          comment: reviewByWithdrawal.get(id).comment
        } : null
      })),
      referrals: referrals.map(({ name, created_at, last_ad_viewed_date }) => ({
        name, created_at, active: last_ad_viewed_date === today()
      })),
      campaigns,
      jobs: relevantJobs.map(job => {
        const application = applicationsByJob.get(job.id);
        return {
          id: job.id,
          title: application?.job_title || job.title,
          description: application?.job_description || job.description,
          plan: application?.job_plan || job.plan,
          pay_amount: application?.job_pay_amount || job.pay_amount,
          payment_timing: application?.job_payment_timing || job.payment_timing,
          status: job.status,
          created_at: job.created_at,
          application: application ? {
            id: application.id, status: application.status, created_at: application.created_at
          } : null
        };
      }),
      training: {
        description: siteSettings.trainingDescription,
        guideUrl: user.plan === freePlan.price ? '' : siteSettings.trainingGuideUrl,
        classUrl: user.plan === freePlan.price ? '' : siteSettings.trainingClassUrl
      },
      webinars: webinars.map(webinar => {
        const request = requestByWebinar.get(webinar.id);
        return { id: webinar.id, title: webinar.title, starts_at: webinar.starts_at, link: request?.status === 'approved' ? webinar.link : null, status: request?.status ?? null };
      }),
      coins: {
        balance: user.coin_balance || 0,
        transactions: await db.find('coin_transactions', { user_id: user.id }, { sort: byIdDesc, limit: 100 })
      },
      coinPriceInfo: await coinPriceInfo(db)
    });
  });
  app.post('/api/coins/redeem-key', auth, worker, async (req, res) => {
    if (!(planFor(req.user.plan) || req.user.plan === freePlan.price) || !text(req.body.key, 100)) return res.status(400).json({ error: 'A registered member account and a valid purchase key are required.' });
    const result = await db.transaction(async tx => {
      const keyRecord = await tx.findOne('coin_keys', { key_hash: hash(req.body.key.trim()), used_at: { $exists: false } });
      if (!keyRecord) return null;
      const used = await tx.updateOne('coin_keys', { id: keyRecord.id, used_at: { $exists: false } }, {
        $set: { used_at: now(), user_id: req.user.id }
      });
      if (!used.matchedCount) return null;
      const credited = await tx.updateOne('users', { id: req.user.id, role: 'worker' }, {
        $inc: { coin_balance: keyRecord.coins }
      });
      if (!credited.matchedCount) return null;
      const purchasePrice = Number.isSafeInteger(keyRecord.price_per_coin) ? keyRecord.price_per_coin : defaultCoinPrice;
      const transaction = await tx.insert('coin_transactions', {
        user_id: req.user.id, type: 'purchase-key', coins: keyRecord.coins,
        amount: keyRecord.coins * purchasePrice, price_per_coin: purchasePrice, created_at: now()
      });
      const user = await tx.findOne('users', { id: req.user.id });
      return { balance: user.coin_balance, transaction };
    });
    if (!result) return res.status(400).json({ error: 'The purchase key is invalid or has already been used.' });
    res.json({ ok: true, balance: result.balance });
  });
  app.post('/api/coins/convert', auth, worker, async (req, res) => {
    const coins = Number(req.body.coins);
    if (!integer(coins) || coins < 1 || coins > 10000) return res.status(400).json({ error: 'Choose between 1 and 10,000 points to convert.' });
    const result = await db.transaction(async tx => {
      const price = await currentCoinPrice(tx);
      const amount = coins * price;
      const updated = await tx.updateOne('users', { id: req.user.id, role: 'worker', balance: { $gte: amount } }, {
        $inc: { balance: -amount, coin_balance: coins }
      });
      if (!updated.matchedCount) return { insufficient: true, amount };
      await tx.insert('coin_transactions', {
        user_id: req.user.id, type: 'wallet-conversion', coins, amount, price_per_coin: price, created_at: now()
      });
      return { user: await tx.findOne('users', { id: req.user.id }), amount };
    });
    if (result.insufficient) return res.status(400).json({ error: `Your available wallet balance is not enough for ₹${result.amount.toLocaleString('en-IN')}.` });
    res.json({ ok: true, balance: result.user.coin_balance, walletBalance: result.user.balance });
  });
  app.post('/api/coins/sell', auth, worker, async (req, res) => {
    const coins = Number(req.body.coins);
    if (!integer(coins) || coins < 1 || coins > 10000) return res.status(400).json({ error: 'Choose between 1 and 10,000 coins to sell.' });
    const result = await db.transaction(async tx => {
      const price = await currentCoinPrice(tx);
      const amount = coins * price;
      const updated = await tx.updateOne('users', { id: req.user.id, role: 'worker', coin_balance: { $gte: coins } }, {
        $inc: { coin_balance: -coins, balance: amount }
      });
      if (!updated.matchedCount) return null;
      const createdAt = now();
      await tx.insert('coin_transactions', {
        user_id: req.user.id, type: 'coin-sale', coins: -coins, amount, price_per_coin: price, created_at: createdAt
      });
      await tx.insert('ledger', {
        user_id: req.user.id, kind: 'coin-sale', amount: amount * 100,
        note: `Sold ${coins} coins at ₹${price} each`, created_at: createdAt
      });
      return { user: await tx.findOne('users', { id: req.user.id }), amount, price };
    });
    if (!result) return res.status(400).json({ error: 'You do not have enough coins to sell.' });
    res.json({
      ok: true, balance: result.user.coin_balance, walletBalance: result.user.balance,
      proceeds: result.amount, price: result.price
    });
  });
  app.post('/api/ads/:id/view', auth, worker, async (req, res) => {
    const campaign = await db.findOne('advertiser_campaigns', { id: Number(req.params.id), status: 'active', ends_at: { $gt: now() } });
    if (!campaign) return res.status(404).json({ error: 'This ad is no longer active.' });
    await db.updateOne('users', { id: req.user.id, role: 'worker' }, { $set: { last_ad_viewed_date: today() } });
    res.json({ ok: true });
  });
  app.get('/api/advertiser/campaigns', auth, async (req, res) => {
    if (req.user.role !== 'advertiser') return res.status(403).json({ error: 'Advertiser access only.' });
    const campaigns = await db.find('advertiser_campaigns', { advertiser_id: req.user.advertiser_id }, { sort: byIdDesc });
    const [advertiser, transactions] = await Promise.all([
      db.findOne('advertisers', { id: req.user.advertiser_id }),
      db.find('advertiser_transactions', { advertiser_id: req.user.advertiser_id }, { sort: byIdDesc, limit: 100 })
    ]);
    res.json({
      balance: advertiser?.balance || 0,
      transactions,
      campaigns: campaigns.map(campaign => ({
      id: campaign.id, headline: campaign.headline, message: campaign.message, link: campaign.link,
      price: campaign.price, status: campaign.status, created_at: campaign.created_at,
      started_at: campaign.started_at || null, ends_at: campaign.ends_at || null
      }))
    });
  });
  app.post('/api/advertiser/redeem-balance-key', auth, async (req, res) => {
    if (req.user.role !== 'advertiser') return res.status(403).json({ error: 'Advertiser access only.' });
    if (!text(req.body.key, 100)) return res.status(400).json({ error: 'Enter a valid advertiser wallet key.' });
    const result = await db.transaction(async tx => {
      const advertiser = await tx.findOne('advertisers', { id: req.user.advertiser_id, status: 'verified' });
      if (!advertiser) return { error: 'The advertiser account is unavailable.' };
      const balanceKey = await tx.findOne('advertiser_balance_keys', {
        key_hash: hash(req.body.key.trim()), used_at: { $exists: false }
      });
      if (!balanceKey) return { error: 'The wallet key is invalid or has already been used.' };
      if (!integer(balanceKey.amount) || balanceKey.amount < 1 || !Number.isSafeInteger((advertiser.balance || 0) + balanceKey.amount)) {
        return { error: 'This wallet key cannot be credited. Contact support.' };
      }
      const timestamp = now();
      const consumedKey = await tx.updateOne('advertiser_balance_keys', {
        id: balanceKey.id, used_at: { $exists: false }
      }, { $set: { used_at: timestamp, advertiser_id: advertiser.id } });
      if (!consumedKey.matchedCount) return { error: 'The wallet key is invalid or has already been used.' };
      const credited = await tx.updateOne('advertisers', { id: advertiser.id, status: 'verified' }, {
        $inc: { balance: balanceKey.amount }
      });
      if (!credited.matchedCount) throw new Error('Advertiser balance credit failed while redeeming a wallet key.');
      await tx.insert('advertiser_transactions', {
        advertiser_id: advertiser.id, type: 'topup-key', amount: balanceKey.amount,
        status: 'approved', key_id: balanceKey.id, created_at: timestamp
      });
      return { ok: true, balance: (advertiser.balance || 0) + balanceKey.amount, amount: balanceKey.amount };
    });
    if (result.error) return res.status(400).json(result);
    res.json(result);
  });
  app.post('/api/advertiser/topups', auth, async (req, res) => {
    if (req.user.role !== 'advertiser') return res.status(403).json({ error: 'Advertiser access only.' });
    res.status(410).json({ error: 'Direct top-up requests are no longer available. Ask the administrator for a wallet key after payment is confirmed.' });
  });
  app.post('/api/advertiser/campaigns', auth, async (req, res) => {
    if (req.user.role !== 'advertiser') return res.status(403).json({ error: 'Advertiser access only.' });
    const { headline, message, link } = req.body;
    let url;
    try { url = new URL(link); } catch { return res.status(400).json({ error: 'Enter a valid HTTPS destination link.' }); }
    if (!text(headline, 100) || !text(message, 500) || url.protocol !== 'https:' || url.href.length > 2048) return res.status(400).json({ error: 'Enter an ad headline, message, and HTTPS destination link.' });
    const campaign = await db.insert('advertiser_campaigns', {
      advertiser_id: req.user.advertiser_id, business_name: req.user.business_name,
      headline: headline.trim(), message: message.trim(), link: url.href,
      price: advertiserAdPrice, status: 'pending', created_at: now()
    });
    res.json({ ok: true, campaign_id: campaign.id, message: 'Ad request submitted. ₹199 will be deducted from your balance after admin approves the ad.' });
  });
  app.post('/api/upgrade', auth, worker, async (req, res) => {
    if (req.user.plan !== freePlan.price) return res.status(400).json({ error: 'Your account already has a paid plan.' });
    if (!text(req.body.key, 100)) return res.status(400).json({ error: 'Enter a plan key.' });
    const result = await db.transaction(async tx => {
      const planKey = await tx.findOne('registration_keys', { key_hash: hash(req.body.key.trim()), kind: 'registration', used_at: { $exists: false } });
      if (!planKey) return { error: 'The key is invalid or has already been used.' };
      const created = now();
      const consumedKey = await tx.updateOne('registration_keys', { id: planKey.id, used_at: { $exists: false } }, { $set: { used_at: created, user_id: req.user.id } });
      if (!consumedKey.matchedCount) return { error: 'The key is invalid or has already been used.' };
      const upgraded = await tx.updateOne('users', { id: req.user.id, plan: freePlan.price }, { $set: { plan: planKey.plan, last_activity: created } });
      if (!upgraded.matchedCount) throw new Error('Free member upgrade failed after the plan key was checked.');
      await tx.insert('ledger', { user_id: req.user.id, kind: 'income', amount: planKey.plan * 100, note: 'Plan upgrade from free ID', created_at: created });
      const ref = req.user.referred_by && await tx.findOne('users', { id: req.user.referred_by, role: 'worker' });
      if (ref) await creditReferralCommissions(tx, ref, planKey.plan, req.user.mobile, created);
      return { ok: true, plan: planKey.plan };
    });
    if (result.error) return res.status(400).json(result);
    res.json(result);
  });
  app.post('/api/renew', auth, worker, async (req, res) => {
    if (!expired(req.user)) return res.status(400).json({ error: 'Your account is already active.' });
    if (!text(req.body.key, 100)) return res.status(400).json({ error: 'Enter a renewal key.' });
    const result = await db.transaction(async tx => {
      const keyRecord = await tx.findOne('registration_keys', { key_hash: hash(req.body.key.trim()), kind: 'renewal', user_id: req.user.id, used_at: { $exists: false } });
      if (!keyRecord) return false;
      const timestamp = now();
      await tx.updateOne('registration_keys', { id: keyRecord.id }, { $set: { used_at: timestamp } });
      await tx.updateOne('users', { id: req.user.id }, { $set: { last_activity: timestamp } });
      await tx.insert('ledger', { user_id: req.user.id, kind: 'income', amount: req.user.plan * 30, note: 'Plan renewal', created_at: timestamp });
      return true;
    });
    if (!result) return res.status(400).json({ error: 'The key is invalid, already used, or not valid for this account.' });
    res.json({ ok: true });
  });
  app.post('/api/tasks/:id/submit', auth, worker, active, upload.single('screenshot'), async (req, res) => {
    const task = await db.findOne('tasks', { id: Number(req.params.id), plan: req.user.plan, date: today() });
    if (!task) return res.status(404).json({ error: 'No task found for today.' });
    if (task.screenshot && !req.file) return res.status(400).json({ error: 'A screenshot is required.' });
    if (await db.findOne('submissions', { task_id: task.id, user_id: req.user.id })) return res.status(409).json({ error: 'This task has already been submitted.' });
    if (req.file && !['image/png', 'image/jpeg', 'image/webp'].includes(req.file.mimetype)) return res.status(400).json({ error: 'Upload a PNG, JPEG, or WebP file.' });
    const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
    const file = req.file ? `${token()}.${extensions[req.file.mimetype]}` : null;
    // Kept in the database because the host's disk is wiped on every restart or deploy.
    if (file) await db.insert('submission_screenshots', { file, data: req.file.buffer, created_at: now() });
    try {
      await db.insert('submissions', { task_id: task.id, user_id: req.user.id, screenshot: file, status: 'pending', note: '', submitted_at: now() });
    } catch (error) {
      if (file) await db.deleteOne('submission_screenshots', { file });
      throw error;
    }
    res.json({ ok: true });
  });
  app.post('/api/withdrawals', auth, worker, async (req, res) => {
    const amount = Number(req.body.amount);
    const { method, details } = req.body;
    if (!integer(amount) || amount < 1000 || !['UPI', 'bank'].includes(method) || !text(details, 300)) return res.status(400).json({ error: 'Enter an amount of at least ₹1,000, a payment method, and valid details.' });
    const result = await db.transaction(async tx => {
      const update = await tx.updateOne('users', { id: req.user.id, balance: { $gte: amount } }, { $inc: { balance: -amount } });
      if (!update.matchedCount) return false;
      await tx.insert('withdrawals', { user_id: req.user.id, amount, method, details: details.trim(), status: 'pending', note: '', created_at: now() });
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Insufficient balance.' });
    res.json({ ok: true });
  });
  app.post('/api/withdrawals/:id/complaint', auth, worker, async (req, res) => {
    const withdrawalId = Number(req.params.id);
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (!Number.isSafeInteger(withdrawalId) || withdrawalId < 1 || !text(message, 1000) || message.length < 10) {
      return res.status(400).json({ error: 'Describe the payout issue in 10–1,000 characters.' });
    }
    const result = await db.transaction(async tx => {
      const withdrawal = await tx.findOne('withdrawals', {
        id: withdrawalId, user_id: req.user.id, status: { $in: ['pending', 'paid'] }
      });
      if (!withdrawal) return { status: 404, error: 'A report can only be filed for your pending or paid withdrawal.' };
      if (await tx.findOne('withdrawal_complaints', { withdrawal_id: withdrawal.id })) {
        return { status: 409, error: 'A payout issue report already exists for this withdrawal.' };
      }
      const created = now();
      const complaint = await tx.insert('withdrawal_complaints', {
        withdrawal_id: withdrawal.id, user_id: req.user.id, message,
        status: 'pending', created_at: created
      });
      return { complaintId: complaint.id };
    }).catch(error => {
      if (error?.code === 11000) return { status: 409, error: 'A payout issue report already exists for this withdrawal.' };
      throw error;
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ ok: true, complaintId: result.complaintId });
  });
  app.post('/api/reviews', auth, worker, async (req, res) => {
    const withdrawalId = Number(req.body.withdrawal_id);
    const rating = Number(req.body.rating);
    const comment = typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
    if (!Number.isSafeInteger(withdrawalId) || withdrawalId < 1 || !Number.isInteger(rating) || rating < 1 || rating > 5 || !text(comment, 1000)) {
      return res.status(400).json({ error: 'Choose a 1–5 star rating and enter a review up to 1,000 characters.' });
    }
    const result = await db.transaction(async tx => {
      const withdrawal = await tx.findOne('withdrawals', { id: withdrawalId, user_id: req.user.id, status: 'paid' });
      if (!withdrawal) return 'unpaid';
      if (await tx.findOne('customer_reviews', { withdrawal_id: withdrawalId })) return 'duplicate';
      await tx.insert('customer_reviews', {
        user_id: req.user.id, withdrawal_id: withdrawalId, rating, comment, status: 'published', created_at: now()
      });
      return 'created';
    });
    if (result === 'unpaid') return res.status(404).json({ error: 'A review can only be submitted after a confirmed payout.' });
    if (result === 'duplicate') return res.status(409).json({ error: 'A review has already been submitted for this payout.' });
    res.json({ ok: true });
  });
  app.post('/api/reviews/:id/edit', auth, worker, async (req, res) => {
    const reviewId = Number(req.params.id);
    const rating = Number(req.body.rating);
    const comment = typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
    if (!Number.isSafeInteger(reviewId) || reviewId < 1 || !Number.isInteger(rating) || rating < 1 || rating > 5 || !text(comment, 1000)) {
      return res.status(400).json({ error: 'Choose a 1–5 star rating and enter a review up to 1,000 characters.' });
    }
    const result = await db.updateOne('customer_reviews', { id: reviewId, user_id: req.user.id, status: 'published' }, {
      $set: { rating, comment, updated_at: now() }
    });
    if (!result.matchedCount) return res.status(404).json({ error: 'Your published review was not found.' });
    res.json({ ok: true });
  });
  app.post('/api/reviews/:id/delete', auth, worker, async (req, res) => {
    const reviewId = Number(req.params.id);
    if (!Number.isSafeInteger(reviewId) || reviewId < 1) return res.status(404).json({ error: 'Review not found.' });
    const result = await db.deleteOne('customer_reviews', { id: reviewId, user_id: req.user.id, status: 'published' });
    if (!result.deletedCount) return res.status(404).json({ error: 'Your published review was not found.' });
    res.json({ ok: true });
  });
  app.post('/api/webinars/:id/request', auth, worker, async (req, res) => {
    const webinarId = Number(req.params.id);
    if (!await db.findOne('webinars', { id: webinarId })) return res.status(404).json({ error: 'Webinar not found.' });
    if (await db.findOne('webinar_requests', { webinar_id: webinarId, user_id: req.user.id })) return res.status(409).json({ error: 'A request already exists.' });
    await db.insert('webinar_requests', { webinar_id: webinarId, user_id: req.user.id, status: 'pending', created_at: now() });
    res.json({ ok: true });
  });
  app.post('/api/chat/start', chatStartLimit, async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
    const threadId = token();
    const createdAt = now();
    await db.insert('chat_threads', { chat_id: threadId, name: name || 'Website visitor', status: 'open', created_at: createdAt, updated_at: createdAt });
    await db.insert('chat_messages', {
      chat_id: threadId, sender: 'assistant', text: 'Hi! How can I help you today? You can ask about plans, registration, withdrawals, or referrals.',
      created_at: createdAt
    });
    res.json({ chatId: threadId });
  });
  app.get('/api/chat/:chatId/messages', async (req, res) => {
    const chatId = req.params.chatId;
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(chatId)) return res.status(400).json({ error: 'Invalid chat session.' });
    if (!await db.findOne('chat_threads', { chat_id: chatId })) return res.status(404).json({ error: 'Chat session not found.' });
    const messages = await db.find('chat_messages', { chat_id: chatId }, { sort: { id: 1 } });
    res.json({ messages: messages.map(({ sender, text, created_at }) => ({ sender, text, created_at })) });
  });
  app.post('/api/chat/:chatId/messages', chatMessageLimit, async (req, res) => {
    const chatId = req.params.chatId;
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(chatId) || !text(message, 1000)) return res.status(400).json({ error: 'Enter a valid message.' });
    const thread = await db.findOne('chat_threads', { chat_id: chatId });
    if (!thread) return res.status(404).json({ error: 'Chat session not found.' });
    const timestamp = now();
    await db.insert('chat_messages', { chat_id: chatId, sender: 'visitor', text: message, created_at: timestamp });
    await db.updateOne('chat_threads', { chat_id: chatId }, { $set: { updated_at: timestamp } });
    const reply = chatAnswer(message);
    await db.insert('chat_messages', { chat_id: chatId, sender: 'assistant', text: reply, created_at: now() });
    res.json({ ok: true, reply });
  });
  app.get('/api/admin/chats', auth, admin, async (req, res) => {
    const threads = await db.find('chat_threads', {}, { sort: { updated_at: -1 } });
    const chats = [];
    for (const thread of threads) {
      const messages = await db.find('chat_messages', { chat_id: thread.chat_id }, { sort: { id: 1 }, limit: 100 });
      chats.push({
        chatId: thread.chat_id, name: thread.name, status: thread.status, created_at: thread.created_at, updated_at: thread.updated_at,
        messages: messages.map(({ sender, text, created_at }) => ({ sender, text, created_at }))
      });
    }
    res.json({ chats });
  });
  app.post('/api/admin/chats/:chatId/reply', auth, admin, async (req, res) => {
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (!text(message, 1000)) return res.status(400).json({ error: 'Enter a valid reply.' });
    if (!await db.findOne('chat_threads', { chat_id: req.params.chatId })) return res.status(404).json({ error: 'Chat not found.' });
    const timestamp = now();
    await db.insert('chat_messages', { chat_id: req.params.chatId, sender: 'admin', text: message, created_at: timestamp });
    await db.updateOne('chat_threads', { chat_id: req.params.chatId }, { $set: { updated_at: timestamp } });
    res.json({ ok: true });
  });

  app.post('/api/admin/site-settings', auth, admin, async (req, res) => {
    const settings = cleanSiteSettings(req.body);
    if (!settings) return res.status(400).json({ error: 'Check the text lengths, email addresses, and HTTPS social profile links.' });
    const existing = await db.findOne('site_settings', { id: 1 });
    const values = { ...settings, updated_at: now(), updated_by: req.user.id };
    if (existing) await db.updateOne('site_settings', { id: 1 }, { $set: values });
    else await db.insert('site_settings', { id: 1, ...values });
    res.json({ ok: true });
  });
  app.post('/api/admin/coin-price', auth, admin, async (req, res) => {
    const price = Number(req.body.price);
    if (!integer(price) || price < 1 || price > maximumCoinPrice) {
      return res.status(400).json({ error: `Enter a whole-rupee coin price between ₹1 and ₹${maximumCoinPrice.toLocaleString('en-IN')}.` });
    }
    await db.transaction(async tx => {
      const currentPrice = await currentCoinPrice(tx);
      if (price === currentPrice) return;
      const date = today();
      const openingPrice = await tx.find('coin_price_history', { date }, { sort: { id: 1 }, limit: 1 });
      if (!openingPrice.length) {
        await tx.insert('coin_price_history', {
          price: currentPrice, date, created_at: now(), created_by: null
        });
      }
      const settings = await tx.findOne('site_settings', { id: 1 });
      if (settings) await tx.updateOne('site_settings', { id: 1 }, { $set: { coin_price: price } });
      else await tx.insert('site_settings', { id: 1, coin_price: price });
      await tx.insert('coin_price_history', {
        price, date, created_at: now(), created_by: req.user.id
      });
    });
    res.json({ ok: true, ...(await coinPriceInfo(db)) });
  });

  app.get('/api/admin', auth, admin, async (req, res) => {
    const users = await db.find('users', { role: 'worker', deleted_at: { $exists: false } }, { sort: byIdDesc });
    const tasks = await db.find('tasks');
    const submissions = await db.find('submissions', {}, { sort: byIdDesc, limit: 300 });
    const withdrawals = await db.find('withdrawals', {}, { sort: byIdDesc, limit: 300 });
    const withdrawalComplaints = await db.find('withdrawal_complaints', {}, { sort: byIdDesc, limit: 500 });
    const webinars = await db.find('webinars', {}, { sort: byIdDesc });
    const webinarRequests = await db.find('webinar_requests', {}, { sort: byIdDesc, limit: 300 });
    const keys = await db.find('registration_keys', {}, { sort: byIdDesc });
    const coinKeys = await db.find('coin_keys', {}, { sort: byIdDesc });
    const advertiserRegistrationKeys = await db.find('advertiser_registration_keys', {}, { sort: byIdDesc });
    const advertiserBalanceKeys = await db.find('advertiser_balance_keys', {}, { sort: byIdDesc });
    const coinTransactions = await db.find('coin_transactions', {}, { sort: byIdDesc, limit: 500 });
    const advertisers = await db.find('advertisers', {}, { sort: byIdDesc });
    const campaigns = await db.find('advertiser_campaigns', {}, { sort: byIdDesc });
    const jobs = await db.find('jobs', {}, { sort: byIdDesc, limit: 500 });
    const jobApplications = await db.find('job_applications', {}, { sort: byIdDesc, limit: 1000 });
    const advertiserTransactions = await db.find('advertiser_transactions', {}, { sort: byIdDesc, limit: 500 });
    const ledger = await db.find('ledger', {}, { sort: byIdDesc, limit: 300 });
    const passwordResetRequests = await db.find('password_reset_requests', {}, { sort: byIdDesc, limit: 500 });
    const siteSettingsRecord = await db.findOne('site_settings', { id: 1 });
    const customerReviews = await db.find('customer_reviews', {}, { sort: { created_at: -1 }, limit: 500 });
    const payoutProofs = await db.find('payout_proofs', {}, { sort: { paid_at: -1 }, limit: 500 });
    const chatThreads = await db.find('chat_threads', {}, { sort: { updated_at: -1 } });
    const chats = [];
    for (const thread of chatThreads) {
      const messages = await db.find('chat_messages', { chat_id: thread.chat_id }, { sort: { id: 1 }, limit: 100 });
      chats.push({
        chatId: thread.chat_id,
        name: thread.name,
        status: thread.status,
        created_at: thread.created_at,
        updated_at: thread.updated_at,
        messages: messages.map(({ sender, text, created_at }) => ({ sender, text, created_at }))
      });
    }
    const allUsers = await db.find('users');
    const usersById = new Map(allUsers.map(user => [user.id, user]));
    const allSubmissions = submissions.length === 300 ? await db.find('submissions') : submissions;
    const allTasks = tasks;
    const todayDate = today();
    const month = monthKey(todayDate);
    const allLedger = ledger.length === 300 ? await db.find('ledger') : ledger;
    const getTask = id => allTasks.find(task => task.id === id);
    const submissionsWithRefs = await Promise.all(submissions.map(async submission => {
      const task = getTask(submission.task_id);
      const user = usersById.get(submission.user_id);
      return task && user ? { id: submission.id, status: submission.status, note: submission.note, has_screenshot: Boolean(submission.screenshot) ? 1 : 0, submitted_at: submission.submitted_at, title: task.title, date: task.date, reward: task.reward, name: user.name, mobile: user.mobile } : null;
    }));
    const userRows = await Promise.all(users.map(async user => ({
      id: user.id, mobile: user.mobile, name: user.name, plan: user.plan, balance: user.balance || 0,
      coin_balance: user.coin_balance || 0,
      last_activity: user.last_activity, notice: user.notice || '', created_at: user.created_at, blocked: user.blocked || false,
      submitted_today: await db.count('submissions', { user_id: user.id, task_id: { $in: allTasks.filter(task => task.date === todayDate).map(task => task.id) } }),
      expired: expired(user)
    })));
    const sums = { income: 0, payout: 0, income_today: 0, payout_today: 0, task_rewards_today: 0, income_month: 0, payout_month: 0 };
    for (const entry of allLedger) {
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(entry.created_at));
      if (entry.kind === 'income') sums.income += entry.amount;
      if (entry.kind === 'payout') sums.payout += entry.amount;
      if (date === todayDate && entry.kind === 'income') sums.income_today += entry.amount;
      if (date === todayDate && entry.kind === 'payout') sums.payout_today += entry.amount;
      if (date === todayDate && entry.kind === 'task') sums.task_rewards_today += entry.amount;
      if (monthKey(date) === month && entry.kind === 'income') sums.income_month += entry.amount;
      if (monthKey(date) === month && entry.kind === 'payout') sums.payout_month += entry.amount;
    }
    for (const key of Object.keys(sums)) sums[key] /= 100;
    const reviewCounts = { total: allSubmissions.length, approved: allSubmissions.filter(item => item.status === 'approved').length, pending: allSubmissions.filter(item => item.status === 'pending').length };
    const requestsWithRefs = webinarRequests.map(request => {
      const webinar = webinars.find(item => item.id === request.webinar_id);
      const user = usersById.get(request.user_id);
      return webinar && user ? { ...request, title: webinar.title, name: user.name, mobile: user.mobile } : null;
    }).filter(Boolean);
    const withdrawalsWithRefs = withdrawals.map(withdrawal => {
      const user = usersById.get(withdrawal.user_id);
      return user ? { ...withdrawal, name: user.name, mobile: user.mobile, plan: user.plan } : null;
    }).filter(Boolean);
    const withdrawalComplaintsWithRefs = (await Promise.all(withdrawalComplaints.map(async complaint => {
      const withdrawal = await db.findOne('withdrawals', { id: complaint.withdrawal_id });
      const user = usersById.get(complaint.user_id);
      return withdrawal && user ? {
        id: complaint.id, withdrawal_id: withdrawal.id, amount: withdrawal.amount,
        withdrawal_status: withdrawal.status, name: user.name, mobile: user.mobile,
        message: complaint.message, status: complaint.status, created_at: complaint.created_at
      } : null;
    }))).filter(Boolean);
    const keysWithRefs = keys.map(key => {
      const user = usersById.get(key.user_id);
      const advertiser = advertisers.find(item => item.id === key.advertiser_id);
      return {
        id: key.id, key: key.key_text, kind: key.kind, plan: key.plan, created_at: key.created_at,
        used_at: key.used_at || null, name: user?.name || advertiser?.business_name || null,
        mobile: user?.mobile || advertiser?.email || null
      };
    });
    const coinKeysWithRefs = coinKeys.map(key => {
      const user = usersById.get(key.user_id);
      return {
        id: key.id, coins: key.coins, price_per_coin: Number.isSafeInteger(key.price_per_coin) ? key.price_per_coin : defaultCoinPrice,
        created_at: key.created_at,
        used_at: key.used_at || null, name: user?.name || null, mobile: user?.mobile || null
      };
    });
    const advertiserRegistrationKeysWithRefs = advertiserRegistrationKeys.map(key => {
      const advertiser = advertisers.find(item => item.id === key.advertiser_id);
      return {
        id: key.id, key: key.key_text, amount: key.amount, created_at: key.created_at,
        used_at: key.used_at || null, business_name: advertiser?.business_name || null,
        email: advertiser?.email || null
      };
    });
    const advertiserBalanceKeysWithRefs = advertiserBalanceKeys.map(key => {
      const advertiser = advertisers.find(item => item.id === key.advertiser_id);
      return {
        id: key.id, key: key.key_text, amount: key.amount, created_at: key.created_at,
        used_at: key.used_at || null, business_name: advertiser?.business_name || null,
        email: advertiser?.email || null
      };
    });
    const coinTransactionsWithRefs = coinTransactions.map(entry => ({
      id: entry.id, type: entry.type, coins: entry.coins, amount: entry.amount,
      created_at: entry.created_at, name: usersById.get(entry.user_id)?.name || null,
      mobile: usersById.get(entry.user_id)?.mobile || null
    }));
    const advertiserTransactionsWithRefs = advertiserTransactions.map(entry => {
      const advertiser = advertisers.find(item => item.id === entry.advertiser_id);
      return {
        id: entry.id, type: entry.type, amount: entry.amount, status: entry.status,
        campaign_id: entry.campaign_id || null, created_at: entry.created_at,
        reviewed_at: entry.reviewed_at || null,
        business_name: advertiser?.business_name || null, email: advertiser?.email || null
      };
    });
    const ledgerWithRefs = ledger.map(entry => ({ ...entry, mobile: usersById.get(entry.user_id)?.mobile || null, amount: entry.amount / 100 }));
    res.json({
      users: userRows, summary: sums, reviews: reviewCounts, pendingWithdrawals: await db.count('withdrawals', { status: 'pending' }),
      siteSettings: siteSettingsValues(siteSettingsRecord || {}),
      coinPriceInfo: await coinPriceInfo(db),
      customerReviews: customerReviews.map(({ id, user_id, withdrawal_id, rating, comment, created_at, status }) => ({
        id, user_id, withdrawal_id, rating, comment, created_at, status
      })),
      payoutProofs: payoutProofs.map(({ id, amount, paid_at, transaction_id }) => ({
        id, amount, paid_at, transactionTail: String(transaction_id).slice(-4),
        transactionId: transaction_id
      })),
      keys: keysWithRefs, coinKeys: coinKeysWithRefs, coinTransactions: coinTransactionsWithRefs,
      advertiserRegistrationKeys: advertiserRegistrationKeysWithRefs,
      advertiserBalanceKeys: advertiserBalanceKeysWithRefs,
      tasks: sortedByDate(allTasks, 'date').slice(0, 200),
      submissions: submissionsWithRefs.filter(Boolean), withdrawals: withdrawalsWithRefs, webinars,
      withdrawalComplaints: withdrawalComplaintsWithRefs,
      webinarRequests: requestsWithRefs, ledger: ledgerWithRefs, chats,
      jobs,
      jobApplications: jobApplications.map(application => {
        const job = jobs.find(item => item.id === application.job_id);
        const user = usersById.get(application.user_id);
        return job && user ? {
          id: application.id, job_id: job.id,
          job_title: application.job_title || job.title,
          plan: application.job_plan || job.plan,
          pay_amount: application.job_pay_amount || job.pay_amount,
          payment_timing: application.job_payment_timing || job.payment_timing,
          user_id: user.id, name: user.name, mobile: user.mobile,
          status: application.status, created_at: application.created_at
        } : null;
      }).filter(Boolean),
      passwordResetRequests: passwordResetRequests.map(({ id, user_id, name, mobile, status, created_at, resolved_at }) => ({
        id, user_id, name, mobile, status, created_at, resolved_at: resolved_at || null
      })),
      advertisers: advertisers.map(({ id, business_name, email, phone, status, balance, created_at }) => ({
        id, business_name, email, phone, status, balance: balance || 0, created_at
      })),
      advertiserTransactions: advertiserTransactionsWithRefs,
      campaigns: campaigns.map(campaign => ({
        id: campaign.id, advertiser_id: campaign.advertiser_id, business_name: campaign.business_name,
        headline: campaign.headline, message: campaign.message, link: campaign.link, price: campaign.price,
        status: campaign.status, created_at: campaign.created_at, started_at: campaign.started_at || null,
        ends_at: campaign.ends_at || null
      }))
    });
  });
  app.get('/api/admin/password-reset-requests.csv', auth, admin, async (req, res) => {
    const requests = await db.find('password_reset_requests', {}, { sort: byIdAsc });
    const rows = [
      ['Request ID', 'Name', 'Mobile', 'Requested at', 'Status', 'Resolved at'],
      ...requests.map(request => [
        request.id, request.name, request.mobile, request.created_at, request.status, request.resolved_at || ''
      ])
    ];
    const csv = `\uFEFF${rows.map(row => row.map(csvCell).join(',')).join('\r\n')}`;
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="password-reset-requests.csv"');
    res.send(csv);
  });
  app.post('/api/admin/keys', auth, admin, async (req, res) => {
    const { kind } = req.body;
    const count = kind === 'registration' ? Number(req.body.count ?? 1) : 1;
    if (!Number.isInteger(count) || count < 1 || count > 100) return res.status(400).json({ error: 'Choose a key count between 1 and 100.' });
    let plan = planFor(req.body.plan);
    let user = null;
    if (kind === 'renewal') {
      user = await db.findOne('users', { mobile: req.body.mobile, role: 'worker' });
      if (!user || !expired(user)) return res.status(400).json({ error: 'Enter the mobile number of a valid inactive worker.' });
      plan = planFor(user.plan);
    } else if (kind !== 'registration') return res.status(400).json({ error: 'Invalid key type.' });
    if (!plan) return res.status(400).json({ error: 'Choose a valid plan.' });
    const keys = [];
    await db.transaction(async tx => {
      for (let index = 0; index < count; index++) {
        const key = token();
        await tx.insert('registration_keys', { key_hash: hash(key), kind, plan: plan?.price ?? null, user_id: user?.id ?? null, password: null, key_text: key, created_at: now() });
        keys.push({ key });
      }
    });
    res.json({ key: keys.length === 1 ? keys[0].key : undefined, keys, count: keys.length, amount: kind === 'renewal' ? plan.price * 30 / 100 : plan.price });
  });
  app.post('/api/admin/advertiser-registration-keys', auth, admin, async (req, res) => {
    const amount = Number(req.body.amount);
    if (!integer(amount) || amount < 1 || amount > 1000000) {
      return res.status(400).json({ error: 'Enter the verified advertiser registration payment amount (₹1–₹1,000,000).' });
    }
    const key = token();
    const timestamp = now();
    await db.insert('advertiser_registration_keys', {
      key_hash: hash(key), key_text: key, amount, created_by: req.user.id,
      payment_confirmed_at: timestamp, created_at: timestamp
    });
    res.status(201).json({ key, amount });
  });
  app.post('/api/admin/advertiser-balance-keys', auth, admin, async (req, res) => {
    const amount = Number(req.body.amount);
    const count = Number(req.body.count ?? 1);
    if (!integer(amount) || amount < 1 || amount > 1000000 || !integer(count) || count < 1 || count > 100) {
      return res.status(400).json({ error: 'Choose a wallet amount from ₹1 to ₹1,000,000 and 1–100 keys.' });
    }
    const keys = [];
    const timestamp = now();
    await db.transaction(async tx => {
      for (let index = 0; index < count; index++) {
        const key = token();
        await tx.insert('advertiser_balance_keys', {
          key_hash: hash(key), key_text: key, amount, created_by: req.user.id, created_at: timestamp
        });
        keys.push({ key });
      }
    });
    res.status(201).json({ keys, count, amount });
  });
  app.post('/api/admin/coin-keys', auth, admin, async (req, res) => {
    const coins = Number(req.body.coins);
    const count = Number(req.body.count ?? 1);
    if (!integer(coins) || coins < 1 || coins > 10000 || !integer(count) || count < 1 || count > 100) {
      return res.status(400).json({ error: 'Choose 1–10,000 points per key and 1–100 keys.' });
    }
    const keys = [];
    let price;
    await db.transaction(async tx => {
      price = await currentCoinPrice(tx);
      for (let index = 0; index < count; index++) {
        const key = token();
        await tx.insert('coin_keys', {
          key_hash: hash(key), coins, price_per_coin: price, created_by: req.user.id, created_at: now()
        });
        keys.push({ key });
      }
    });
    res.json({ keys, count, coins, price, amount: coins * price * count });
  });
  app.post('/api/admin/advertisers/:id/status', auth, admin, async (req, res) => {
    const { status } = req.body;
    if (!['verified', 'blocked'].includes(status)) return res.status(400).json({ error: 'Choose a valid advertiser status.' });
    const result = await db.updateOne('advertisers', { id: Number(req.params.id) }, { $set: { status } });
    if (!result.matchedCount) return res.status(404).json({ error: 'Advertiser not found.' });
    if (status === 'blocked') await db.deleteMany('sessions', { user_id: -Number(req.params.id) });
    res.json({ ok: true });
  });
  app.post('/api/admin/advertiser-topups/:id', auth, admin, async (req, res) => {
    const { status } = req.body;
    if (status !== 'rejected') return res.status(400).json({ error: 'Legacy top-up requests cannot credit the wallet directly. Verify payment and issue a one-time balance key instead.' });
    const result = await db.transaction(async tx => {
      const topup = await tx.findOne('advertiser_transactions', {
        id: Number(req.params.id), type: 'topup', status: 'pending'
      });
      if (!topup) return null;
      const advertiser = await tx.findOne('advertisers', { id: topup.advertiser_id, status: 'verified' });
      if (!advertiser) return { error: 'The advertiser account is unavailable.' };
      const reviewedAt = now();
      const updated = await tx.updateOne('advertiser_transactions', { id: topup.id, status: 'pending' }, {
        $set: { status, reviewed_at: reviewedAt, reviewed_by: req.user.id }
      });
      if (!updated.matchedCount) return null;
      return { ok: true };
    });
    if (!result) return res.status(404).json({ error: 'Pending top-up request not found or already reviewed.' });
    if (result.error) return res.status(400).json({ error: result.error });
    res.json({ ok: true });
  });
  app.post('/api/admin/campaigns/:id/status', auth, admin, async (req, res) => {
    const { status } = req.body;
    if (!['active', 'rejected'].includes(status)) return res.status(400).json({ error: 'Choose a valid campaign decision.' });
    const result = await db.transaction(async tx => {
      const campaign = await tx.findOne('advertiser_campaigns', { id: Number(req.params.id), status: 'pending' });
      if (!campaign) return { error: 'Pending ad request not found or already reviewed.' };
      const timestamp = now();
      if (status === 'active') {
        const advertiser = await tx.findOne('advertisers', { id: campaign.advertiser_id, status: 'verified' });
        if (!advertiser) return { error: 'The advertiser account is unavailable.' };
        const charged = await tx.updateOne('advertisers', {
          id: advertiser.id, status: 'verified', balance: { $gte: advertiserAdPrice }
        }, { $inc: { balance: -advertiserAdPrice } });
        if (!charged.matchedCount) return { error: 'Advertiser balance is insufficient. Ask them to add funds before activating this ad.' };
        await tx.insert('advertiser_transactions', {
          advertiser_id: advertiser.id, type: 'ad-charge', amount: -advertiserAdPrice,
          status: 'charged', campaign_id: campaign.id, created_at: timestamp
        });
      }
      const changes = status === 'active'
        ? { status, started_at: timestamp, ends_at: new Date(Date.now() + 86400000).toISOString(), reviewed_at: timestamp }
        : { status, reviewed_at: timestamp };
      const updated = await tx.updateOne('advertiser_campaigns', { id: campaign.id, status: 'pending' }, { $set: changes });
      if (!updated.matchedCount) throw new Error('Pending ad campaign changed during review.');
      return { ok: true };
    });
    if (result.error) return res.status(400).json({ error: result.error });
    res.json({ ok: true });
  });
  app.post('/api/admin/jobs', auth, admin, async (req, res) => {
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const plan = planFor(req.body.plan);
    const payAmount = Number(req.body.pay_amount);
    const paymentTiming = req.body.payment_timing;
    if (!text(title, 120) || !text(description, 3000) || !plan
      || !integer(payAmount) || payAmount < 1 || payAmount > 10000000
      || !['monthly', 'completion'].includes(paymentTiming)) {
      return res.status(400).json({ error: 'Enter a job title, description, valid plan, payment amount, and payment schedule.' });
    }
    const created = now();
    const job = await db.insert('jobs', {
      title, description, plan: plan.price, pay_amount: payAmount,
      payment_timing: paymentTiming, status: 'open', created_at: created, updated_at: created
    });
    res.status(201).json({ ok: true, jobId: job.id });
  });
  app.put('/api/admin/jobs/:id', auth, admin, async (req, res) => {
    const jobId = Number(req.params.id);
    if (!Number.isSafeInteger(jobId) || jobId < 1) return res.status(404).json({ error: 'Job opportunity not found.' });
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const plan = planFor(req.body.plan);
    const payAmount = Number(req.body.pay_amount);
    const paymentTiming = req.body.payment_timing;
    if (!text(title, 120) || !text(description, 3000) || !plan
      || !integer(payAmount) || payAmount < 1 || payAmount > 10000000
      || !['monthly', 'completion'].includes(paymentTiming)) {
      return res.status(400).json({ error: 'Enter a job title, description, valid plan, payment amount, and payment schedule.' });
    }
    const result = await db.updateOne('jobs', { id: jobId }, {
      $set: {
        title, description, plan: plan.price, pay_amount: payAmount,
        payment_timing: paymentTiming, updated_at: now()
      }
    });
    if (!result.matchedCount) return res.status(404).json({ error: 'Job opportunity not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/jobs/:id/status', auth, admin, async (req, res) => {
    const jobId = Number(req.params.id);
    if (!Number.isSafeInteger(jobId) || jobId < 1 || !['open', 'closed'].includes(req.body.status)) {
      return res.status(400).json({ error: 'Choose a valid job and open or closed status.' });
    }
    const result = await db.updateOne('jobs', { id: jobId }, {
      $set: { status: req.body.status, updated_at: now() }
    });
    if (!result.matchedCount) return res.status(404).json({ error: 'Job opportunity not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/job-applications/:id/status', auth, admin, async (req, res) => {
    const applicationId = Number(req.params.id);
    const status = req.body.status;
    if (!Number.isSafeInteger(applicationId) || applicationId < 1
      || !['reviewing', 'selected', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Choose a valid application status.' });
    }
    const result = await db.updateOne('job_applications', { id: applicationId }, {
      $set: { status, reviewed_at: now(), reviewed_by: req.user.id }
    });
    if (!result.matchedCount) return res.status(404).json({ error: 'Job application not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/tasks', auth, admin, async (req, res) => {
    const { date, title, instructions, screenshot } = req.body;
    const submittedLink = req.body.link === undefined ? '' : req.body.link;
    const link = typeof submittedLink === 'string' ? submittedLink.trim() : null;
    const validLink = link !== null && link.length <= 2048 && (!link || (URL.canParse(link) && new URL(link).protocol === 'https:'));
    const plan = String(req.body.plan) === '0' ? freePlan : planFor(req.body.plan);
    const reward = Number(req.body.reward);
    if (!plan || !/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date < today() || !text(title, 120) || !text(instructions, 2000) || !integer(reward) || reward < 1 || typeof screenshot !== 'boolean' || !validLink) return res.status(400).json({ error: 'Enter a valid plan, today or a future date, task details, rate, and optional HTTPS link.' });
    if (plan.price === 999 && reward !== 10) return res.status(400).json({ error: 'Each task in the ₹999 plan must have a ₹10 rate.' });
    const existing = await db.find('tasks', { date, plan: plan.price });
    if (existing.length >= plan.tasks || existing.reduce((sum, task) => sum + task.reward, 0) + reward > plan.daily) return res.status(400).json({ error: 'This exceeds the plan daily task count or earnings limit.' });
    await db.insert('tasks', { date, plan: plan.price, title: title.trim(), instructions: instructions.trim(), reward, screenshot: screenshot ? 1 : 0, link });
    res.json({ ok: true });
  });
  app.post('/api/admin/tasks/:id/delete', auth, admin, async (req, res) => {
    const taskId = Number(req.params.id);
    const task = await db.findOne('tasks', { id: taskId });
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (await db.findOne('submissions', { task_id: task.id })) return res.status(400).json({ error: 'A task with submissions cannot be deleted.' });
    await db.deleteOne('tasks', { id: task.id });
    res.json({ ok: true });
  });
  app.post('/api/admin/submissions/:id', auth, admin, async (req, res) => {
    const { status, note = '' } = req.body;
    if (!['approved', 'rejected'].includes(status) || typeof note !== 'string' || note.length > 500) return res.status(400).json({ error: 'Choose a valid decision and note.' });
    const result = await db.transaction(async tx => {
      const submission = await tx.findOne('submissions', { id: Number(req.params.id), status: 'pending' });
      const task = submission && await tx.findOne('tasks', { id: submission.task_id });
      if (!submission || !task) return false;
      const timestamp = now();
      await tx.updateOne('submissions', { id: submission.id, status: 'pending' }, { $set: { status, note: note.trim(), reviewed_at: timestamp } });
      if (status === 'approved') {
        const user = await tx.findOne('users', { id: submission.user_id });
        if (!user) return false;
        await tx.updateOne('users', { id: user.id }, { $inc: { balance: task.reward }, $set: { last_activity: expired(user) ? user.last_activity : timestamp } });
        await tx.insert('ledger', { user_id: user.id, kind: 'task', amount: task.reward * 100, note: `Task #${task.id}`, created_at: timestamp });
      }
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Request not found or already reviewed.' });
    res.json({ ok: true });
  });
  app.get('/api/admin/submissions/:id/screenshot', auth, admin, async (req, res) => {
    const submission = await db.findOne('submissions', { id: Number(req.params.id) });
    if (!submission?.screenshot) return res.status(404).json({ error: 'Screenshot not found.' });
    res.set('Content-Disposition', 'inline');
    const stored = await db.findOne('submission_screenshots', { file: submission.screenshot });
    if (stored) {
      const data = Buffer.isBuffer(stored.data) ? stored.data : Buffer.from(stored.data.value());
      return res.type(path.extname(submission.screenshot)).send(data);
    }
    // Screenshots submitted before database storage may still be on disk.
    const oldFile = path.join(dir, submission.screenshot);
    if (!fs.existsSync(oldFile)) return res.status(404).json({ error: 'Screenshot not found.' });
    res.sendFile(oldFile);
  });
  app.post('/api/admin/withdrawals/:id', auth, admin, async (req, res) => {
    const { status, note = '', transaction_id: transactionId } = req.body;
    if (!['paid', 'rejected'].includes(status) || typeof note !== 'string' || note.length > 500) return res.status(400).json({ error: 'Choose a valid decision and note.' });
    if (status === 'paid' && (typeof transactionId !== 'string' || !/^[A-Za-z0-9._/-]{6,100}$/.test(transactionId.trim()))) {
      return res.status(400).json({ error: 'Enter the actual payment transaction ID before marking this withdrawal paid.' });
    }
    const transactionHash = status === 'paid' ? hash(transactionId.trim().toLowerCase()) : null;
    if (transactionHash) {
      const existingWithdrawal = await db.findOne('withdrawals', { transaction_id_hash: transactionHash });
      if (existingWithdrawal) {
        const duplicateStatus = existingWithdrawal.id === Number(req.params.id) ? 400 : 409;
        return res.status(duplicateStatus).json({ error: 'That payment has already been recorded or the transaction ID is already in use.' });
      }
    }
    const result = await db.transaction(async tx => {
      const withdrawal = await tx.findOne('withdrawals', { id: Number(req.params.id), status: 'pending' });
      if (!withdrawal) return false;
      const timestamp = now();
      const withdrawalValues = { status, note: note.trim(), reviewed_at: timestamp };
      if (status === 'paid') {
        withdrawalValues.transaction_id = transactionId.trim();
        withdrawalValues.transaction_id_hash = transactionHash;
        withdrawalValues.paid_at = timestamp;
      }
      await tx.updateOne('withdrawals', { id: withdrawal.id, status: 'pending' }, { $set: withdrawalValues });
      if (status === 'rejected') await tx.updateOne('users', { id: withdrawal.user_id }, { $inc: { balance: withdrawal.amount } });
      else {
        await tx.insert('ledger', { user_id: withdrawal.user_id, kind: 'payout', amount: withdrawal.amount * 100, note: `Withdrawal #${withdrawal.id}`, created_at: timestamp });
        await tx.insert('payout_proofs', {
          withdrawal_id: withdrawal.id, user_id: withdrawal.user_id, amount: withdrawal.amount,
          paid_at: timestamp, transaction_id: transactionId.trim(), transaction_id_hash: transactionHash
        });
      }
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Request not found or already reviewed.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/withdrawal-complaints/:id', auth, admin, async (req, res) => {
    const complaintId = Number(req.params.id);
    const { status } = req.body;
    if (!Number.isSafeInteger(complaintId) || complaintId < 1
      || !['verified', 'dismissed', 'resolved'].includes(status)) {
      return res.status(400).json({ error: 'Choose a valid payout issue report and status.' });
    }
    const complaint = await db.findOne('withdrawal_complaints', { id: complaintId });
    if (!complaint) return res.status(404).json({ error: 'Payout issue report not found.' });
    const allowed = complaint.status === 'pending'
      ? ['verified', 'dismissed', 'resolved']
      : complaint.status === 'verified' ? ['resolved'] : [];
    if (!allowed.includes(status)) return res.status(409).json({ error: 'This payout issue report has already been reviewed.' });
    const timestamp = now();
    const changes = {
      status,
      reviewed_at: timestamp,
      reviewed_by: req.user.id
    };
    if (status === 'verified') changes.verified_at = timestamp;
    if (status === 'resolved') changes.resolved_at = timestamp;
    const result = await db.updateOne('withdrawal_complaints', {
      id: complaintId, status: complaint.status
    }, { $set: changes });
    if (!result.matchedCount) return res.status(409).json({ error: 'This payout issue report changed; refresh and try again.' });
    res.json({ ok: true, payoutNotice: (await db.count('withdrawal_complaints', { status: 'verified' })) > 0 });
  });
  app.post('/api/admin/customer-reviews/:id/delete', auth, admin, async (req, res) => {
    const result = await db.updateOne('customer_reviews', { id: Number(req.params.id), status: 'published' }, {
      $set: { status: 'hidden', removed_at: now(), removed_by: req.user.id }
    });
    if (!result.matchedCount) return res.status(404).json({ error: 'Published review not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/customer-reviews/:id/edit', auth, admin, async (req, res) => {
    const reviewId = Number(req.params.id);
    const rating = Number(req.body.rating);
    const comment = typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
    if (!Number.isSafeInteger(reviewId) || reviewId < 1 || !Number.isInteger(rating) || rating < 1 || rating > 5 || !text(comment, 1000)) {
      return res.status(400).json({ error: 'Choose a 1–5 star rating and enter a review up to 1,000 characters.' });
    }
    const result = await db.updateOne('customer_reviews', { id: reviewId, status: 'published' }, {
      $set: { rating, comment, updated_at: now(), updated_by: req.user.id }
    });
    if (!result.matchedCount) return res.status(404).json({ error: 'Published review not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/payout-proofs/:id/delete', auth, admin, async (req, res) => {
    const result = await db.deleteOne('payout_proofs', { id: Number(req.params.id) });
    if (!result.deletedCount) return res.status(404).json({ error: 'Payout proof not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/payout-proofs/:id/edit', auth, admin, async (req, res) => {
    const proofId = Number(req.params.id);
    const amount = Number(req.body.amount);
    const transactionId = typeof req.body.transaction_id === 'string' ? req.body.transaction_id.trim() : '';
    const paidAt = typeof req.body.paid_at === 'string' ? req.body.paid_at.trim() : '';
    if (!Number.isSafeInteger(proofId) || proofId < 1 || !Number.isSafeInteger(amount) || amount < 1 || transactionId.length < 4 || transactionId.length > 100) {
      return res.status(400).json({ error: 'Enter a valid amount and transaction ID.' });
    }
    const paidAtDate = paidAt ? new Date(paidAt) : null;
    if (paidAtDate && Number.isNaN(paidAtDate.getTime())) return res.status(400).json({ error: 'Enter a valid payout date.' });
    const proof = await db.findOne('payout_proofs', { id: proofId });
    if (!proof) return res.status(404).json({ error: 'Payout proof not found.' });
    const transactionHash = hash(transactionId.toLowerCase());
    const duplicate = await db.findOne('payout_proofs', { transaction_id_hash: transactionHash });
    if (duplicate && duplicate.id !== proofId) return res.status(409).json({ error: 'That transaction ID is already in use.' });
    await db.transaction(async tx => {
      const timestamp = paidAtDate ? paidAtDate.toISOString() : proof.paid_at;
      await tx.updateOne('payout_proofs', { id: proofId }, { $set: {
        amount, paid_at: timestamp, transaction_id: transactionId, transaction_id_hash: transactionHash,
        updated_at: now(), updated_by: req.user.id
      } });
      await tx.updateOne('withdrawals', { id: proof.withdrawal_id }, { $set: {
        amount, transaction_id: transactionId, transaction_id_hash: transactionHash, paid_at: timestamp
      } });
      await tx.updateOne('ledger', { user_id: proof.user_id, kind: 'payout', note: `Withdrawal #${proof.withdrawal_id}` }, { $set: {
        amount: amount * 100, created_at: timestamp
      } });
    });
    res.json({ ok: true });
  });
  app.post('/api/admin/free-members', auth, admin, async (req, res) => {
    const { name, mobile, referral } = req.body;
    if (!text(name, 100) || !/^\d{10}$/.test(mobile || '') || (referral && !text(referral, 100))) return res.status(400).json({ error: 'Enter a name and a 10-digit mobile number.' });
    if (await db.findOne('users', { mobile })) return res.status(409).json({ error: 'This mobile number is already registered.' });
    const ref = referral ? await db.findOne('users', { referral_code: referral.trim(), role: 'worker' }) : null;
    if (referral && !ref) return res.status(400).json({ error: 'The referral code is invalid.' });
    const password = temporaryPassword();
    const created = now();
    try {
      await db.insert('users', {
        mobile, name: name.trim(), password: passwordHash(password), must_change_password: true, role: 'worker',
        plan: freePlan.price, balance: 0, coin_balance: 0,
        referral_code: crypto.randomBytes(6).toString('hex').toUpperCase(), referred_by: ref ? ref.id : null,
        last_activity: created, notice: '', blocked: false, created_at: created
      });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ error: 'This mobile number is already registered.' });
      throw error;
    }
    res.status(201).json({ temporaryPassword: password });
  });
  app.post('/api/admin/users/:id/notice', auth, admin, async (req, res) => {
    if (typeof req.body.notice !== 'string' || req.body.notice.length > 500) return res.status(400).json({ error: 'Keep the notice under 500 characters.' });
    const result = await db.updateOne('users', { id: Number(req.params.id), role: 'worker' }, { $set: { notice: req.body.notice.trim() } });
    if (!result.matchedCount) return res.status(404).json({ error: 'Worker not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/users/:id/reset-password', auth, admin, async (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1) return res.status(404).json({ error: 'Worker not found.' });
    const user = await db.findOne('users', { id: userId, role: 'worker', deleted_at: { $exists: false } });
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    const password = temporaryPassword();
    await db.transaction(async tx => {
      const timestamp = now();
      await tx.updateOne('users', { id: userId }, { $set: { password: passwordHash(password), must_change_password: true } });
      const requests = await tx.find('password_reset_requests', { user_id: userId, status: 'pending' });
      for (const request of requests) {
        await tx.updateOne('password_reset_requests', { id: request.id, status: 'pending' }, {
          $set: { status: 'completed', resolved_at: timestamp, resolved_by: req.user.id }
        });
      }
      await tx.deleteMany('sessions', { user_id: userId });
    });
    res.json({ temporaryPassword: password });
  });
  app.post('/api/admin/users/:id/block', auth, admin, async (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1 || typeof req.body.blocked !== 'boolean') return res.status(400).json({ error: 'Choose whether to block or unblock this worker.' });
    const user = await db.findOne('users', { id: userId, role: 'worker', deleted_at: { $exists: false } });
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    await db.transaction(async tx => {
      await tx.updateOne('users', { id: userId }, { $set: { blocked: req.body.blocked } });
      if (req.body.blocked) await tx.deleteMany('sessions', { user_id: userId });
    });
    res.json({ ok: true });
  });
  app.post('/api/admin/users/:id/delete', auth, admin, async (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1) return res.status(404).json({ error: 'Worker not found.' });
    const user = await db.findOne('users', { id: userId, role: 'worker', deleted_at: { $exists: false } });
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    await db.transaction(async tx => {
      await tx.updateOne('users', { id: userId }, { $set: { blocked: true, deleted_at: now(), notice: '' } });
      await tx.deleteMany('sessions', { user_id: userId });
    });
    res.json({ ok: true });
  });
  app.post('/api/admin/webinars', auth, admin, async (req, res) => {
    const { title, starts_at, link } = req.body;
    let url;
    try { url = new URL(link); } catch { return res.status(400).json({ error: 'Enter a valid HTTPS webinar link.' }); }
    if (!text(title, 120) || !text(starts_at, 100) || !Number.isFinite(Date.parse(starts_at)) || url.protocol !== 'https:') return res.status(400).json({ error: 'Enter a valid title, time, and HTTPS link.' });
    await db.insert('webinars', { title: title.trim(), starts_at: new Date(starts_at).toISOString(), link: url.href });
    res.json({ ok: true });
  });
  app.post('/api/admin/webinar-requests/:id', auth, admin, async (req, res) => {
    const { status } = req.body;
    if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Choose a valid decision.' });
    const result = await db.transaction(async tx => {
      const request = await tx.findOne('webinar_requests', { id: Number(req.params.id), status: 'pending' });
      if (!request) return false;
      const timestamp = now();
      await tx.updateOne('webinar_requests', { id: request.id, status: 'pending' }, { $set: { status, reviewed_at: timestamp } });
      if (status === 'approved') await tx.insert('ledger', { user_id: request.user_id, kind: 'income', amount: 9900, note: `Webinar #${request.webinar_id}`, created_at: timestamp });
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Request not found or already reviewed.' });
    res.json({ ok: true });
  });

  app.get('/api/admin/earnings/daily', auth, admin, async (req, res) => {
    const days = Number(req.query.days) || 30;
    const entries = await db.find('ledger');
    const grouped = new Map();
    for (const entry of entries) {
      if (!withinLast(entry.created_at, days, 'days')) continue;
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(entry.created_at));
      const row = grouped.get(date) || { date, task_earnings: 0, registrations: 0, referrals: 0, payouts: 0 };
      if (entry.kind === 'task') row.task_earnings += entry.amount;
      if (entry.kind === 'income') row.registrations += entry.amount;
      if (entry.kind === 'referral') row.referrals += entry.amount;
      if (entry.kind === 'payout') row.payouts += entry.amount;
      grouped.set(date, row);
    }
    const dailyEarnings = [...grouped.values()].sort((a, b) => b.date.localeCompare(a.date)).map(row => ({
      ...row, task_earnings: row.task_earnings / 100, registrations: row.registrations / 100, referrals: row.referrals / 100, payouts: row.payouts / 100,
      total_earnings: (row.task_earnings + row.registrations + row.referrals) / 100,
      net: (row.task_earnings + row.registrations + row.referrals - row.payouts) / 100
    }));
    res.json({ dailyEarnings });
  });
  app.get('/api/admin/earnings/monthly', auth, admin, async (req, res) => {
    const months = Number(req.query.months) || 12;
    const entries = await db.find('ledger');
    const grouped = new Map();
    for (const entry of entries) {
      if (!withinLast(entry.created_at, months, 'months')) continue;
      const month = monthKey(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(entry.created_at)));
      const row = grouped.get(month) || { month, task_earnings: 0, registrations: 0, referrals: 0, payouts: 0, new_registrations: 0 };
      if (entry.kind === 'task') row.task_earnings += entry.amount;
      if (entry.kind === 'income') { row.registrations += entry.amount; row.new_registrations++; }
      if (entry.kind === 'referral') row.referrals += entry.amount;
      if (entry.kind === 'payout') row.payouts += entry.amount;
      grouped.set(month, row);
    }
    const monthlyEarnings = [...grouped.values()].sort((a, b) => b.month.localeCompare(a.month)).map(row => ({
      ...row, task_earnings: row.task_earnings / 100, registrations: row.registrations / 100, referrals: row.referrals / 100, payouts: row.payouts / 100,
      total_earnings: (row.task_earnings + row.registrations + row.referrals) / 100,
      net: (row.task_earnings + row.registrations + row.referrals - row.payouts) / 100
    }));
    res.json({ monthlyEarnings });
  });
  app.get('/api/admin/worker/:id/earnings', auth, admin, async (req, res) => {
    const user = await db.findOne('users', { id: Number(req.params.id), role: 'worker' });
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    const entries = await db.find('ledger', { user_id: user.id, kind: { $in: ['task', 'payout'] } });
    const daily = new Map();
    const monthly = new Map();
    for (const entry of entries) {
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(entry.created_at));
      const day = daily.get(date) || { date, earned: 0, withdrawn: 0 };
      const month = monthKey(date);
      const monthRow = monthly.get(month) || { month, earned: 0, withdrawn: 0 };
      if (entry.kind === 'task') { day.earned += entry.amount; monthRow.earned += entry.amount; }
      else { day.withdrawn += entry.amount; monthRow.withdrawn += entry.amount; }
      daily.set(date, day);
      monthly.set(month, monthRow);
    }
    res.json({
      user: { id: user.id, mobile: user.mobile, name: user.name, plan: user.plan, balance: user.balance || 0 },
      dailyEarnings: [...daily.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 90).map(row => ({ ...row, earned: row.earned / 100, withdrawn: row.withdrawn / 100 })),
      monthlyEarnings: [...monthly.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 24).map(row => ({ ...row, earned: row.earned / 100, withdrawn: row.withdrawn / 100 }))
    });
  });
  app.get('/admin', async (req, res) => {
    const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('session='));
    const session = cookie && cookie.slice(8);
    const record = session && await db.findOne('sessions', { token: hash(session), $or: [{ expires: { $exists: false } }, { expires: { $gt: now() } }] });
    const user = record && await db.findOne('users', { id: record.user_id });
    const page = user?.role === 'admin' ? 'index.html' : 'admin.html';
    res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'public', page));
  });
  // The About page was removed; send old links to the homepage.
  app.get('/about', (req, res) => res.redirect('/'));
  app.get([
    '/privacy-policy', '/terms', '/refund-policy',
    '/faq', '/reviews', '/payouts'
  ], (req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(path.join(__dirname, 'public', 'site-page.html'));
  });
  app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));
  app.use((error, req, res, next) => {
    console.error(error);
    if (error instanceof multer.MulterError) return res.status(400).json({ error: 'The file must be smaller than 5 MB.' });
    res.status(500).json({ error: 'A server error occurred. Please try again.' });
  });
  return { app, db };
}

if (require.main === module) {
  createApp().then(({ app }) => {
    const port = Number(process.env.PORT || 3000);
    const host = process.env.HOST || '127.0.0.1';
    app.listen(port, host, () => console.log(`Listening on http://${host}:${port}`));
  }).catch(error => {
    console.error('Application startup failed:', error);
    process.exitCode = 1;
  });
}
module.exports = { createApp, plans, expired, chatAnswer };
