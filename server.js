'use strict';

const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const defaultWhatsAppNumber = '916269065434';
const plans = [
  { price: 999, tasks: 2, daily: 20, days: 5 },
  { price: 1999, tasks: 3, daily: 40, days: 4 },
  { price: 4999, tasks: 5, daily: 100, days: 3 },
  { price: 9999, tasks: 7, daily: 200, days: 2 },
  { price: 19999, tasks: 10, daily: 400, days: 1 },
  { price: 49999, tasks: 20, daily: 1000, days: 0 }
];
const planFor = price => plans.find(p => p.price === Number(price));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const token = () => crypto.randomBytes(24).toString('base64url');
function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function passwordMatches(password, stored) {
  const [salt, digest] = stored.split(':');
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
const expired = user => Date.now() - Date.parse(user.last_activity) >= 10 * 86400000;
const text = (value, max = 500) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const integer = value => Number.isSafeInteger(Number(value));
const strongWorkerPassword = value => typeof value === 'string' && value.length >= 8 && value.length <= 200
  && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9\s]/.test(value);

function createApp(options = {}) {
  const production = process.env.NODE_ENV === 'production';
  const defaultDataDir = path.join(__dirname, 'data');
  const renderDiskDir = '/var/data';
  const dir = options.dataDir || process.env.DATA_DIR || (production && fs.existsSync(renderDiskDir) ? renderDiskDir : defaultDataDir);
  const origin = options.origin || process.env.APP_ORIGIN;
  const whatsapp = options.whatsapp || process.env.WHATSAPP_NUMBER || defaultWhatsAppNumber;
  if (production && (!origin || !/^https:\/\//.test(origin))) throw new Error('Production requires an HTTPS APP_ORIGIN.');
  if (whatsapp && !/^[1-9]\d{9,14}$/.test(whatsapp)) throw new Error('WHATSAPP_NUMBER must include country code and digits only.');
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, 'app.sqlite');
  const legacyDir = options.legacyDataDir || (production && path.resolve(dir) !== path.resolve(defaultDataDir) ? defaultDataDir : null);
  if (legacyDir && path.resolve(legacyDir) !== path.resolve(dir) && !fs.existsSync(dbPath)) {
    const legacyDbPath = path.join(legacyDir, 'app.sqlite');
    if (fs.existsSync(legacyDbPath)) {
      const tempDbPath = `${dbPath}.migrating`;
      const tempWalPath = `${dbPath}-wal.migrating`;
      const legacyWalPath = `${legacyDbPath}-wal`;
      fs.copyFileSync(legacyDbPath, tempDbPath);
      if (fs.existsSync(legacyWalPath)) fs.copyFileSync(legacyWalPath, tempWalPath);
      else if (fs.existsSync(tempWalPath)) fs.unlinkSync(tempWalPath);
      const walPath = `${dbPath}-wal`;
      if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
      if (fs.existsSync(tempWalPath)) fs.renameSync(tempWalPath, walPath);
      fs.renameSync(tempDbPath, dbPath);
    }
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, mobile TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'worker', plan INTEGER, balance INTEGER NOT NULL DEFAULT 0,
      referral_code TEXT UNIQUE, referred_by INTEGER REFERENCES users(id), last_activity TEXT NOT NULL,
      notice TEXT NOT NULL DEFAULT '', blocked INTEGER NOT NULL DEFAULT 0, deleted_at TEXT,
      must_change_password INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS registration_keys (
      id INTEGER PRIMARY KEY, key_hash TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, plan INTEGER NOT NULL,
      user_id INTEGER REFERENCES users(id), password TEXT, key_text TEXT, used_at TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY, date TEXT NOT NULL, plan INTEGER NOT NULL, title TEXT NOT NULL,
      instructions TEXT NOT NULL, reward INTEGER NOT NULL, screenshot INTEGER NOT NULL DEFAULT 0,
      link TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id), user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending', screenshot TEXT, note TEXT NOT NULL DEFAULT '',
      submitted_at TEXT NOT NULL, reviewed_at TEXT, UNIQUE(task_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), kind TEXT NOT NULL, amount INTEGER NOT NULL,
      note TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS withdrawals (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount INTEGER NOT NULL,
      method TEXT NOT NULL, details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
      note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, reviewed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS webinars (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, starts_at TEXT NOT NULL, link TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS webinar_requests (
      id INTEGER PRIMARY KEY, webinar_id INTEGER NOT NULL REFERENCES webinars(id), user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, reviewed_at TEXT,
      UNIQUE(webinar_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS advertisers (
      id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, business_name TEXT NOT NULL, phone TEXT NOT NULL,
      password TEXT NOT NULL, adv_key TEXT UNIQUE NOT NULL, points_balance INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, verified_at TEXT
    );
    CREATE TABLE IF NOT EXISTS advertiser_campaigns (
      id INTEGER PRIMARY KEY, advertiser_id INTEGER NOT NULL REFERENCES advertisers(id), name TEXT NOT NULL,
      description TEXT NOT NULL, budget INTEGER NOT NULL, budget_type TEXT NOT NULL, 
      views INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0, conversions INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT
    );
    CREATE TABLE IF NOT EXISTS advertiser_transactions (
      id INTEGER PRIMARY KEY, advertiser_id INTEGER NOT NULL REFERENCES advertisers(id), 
      type TEXT NOT NULL, points INTEGER NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL
    );`);
  const registrationKeyColumns = db.prepare('PRAGMA table_info(registration_keys)').all();
  if (!registrationKeyColumns.some(column => column.name === 'key_text')) {
    db.exec('ALTER TABLE registration_keys ADD COLUMN key_text TEXT');
  }
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some(column => column.name === 'blocked')) {
    db.exec('ALTER TABLE users ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0');
  }
  if (!userColumns.some(column => column.name === 'deleted_at')) {
    db.exec('ALTER TABLE users ADD COLUMN deleted_at TEXT');
  }
  if (!userColumns.some(column => column.name === 'must_change_password')) {
    db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  }
  const taskColumns = db.prepare('PRAGMA table_info(tasks)').all();
  if (!taskColumns.some(column => column.name === 'link')) {
    db.exec("ALTER TABLE tasks ADD COLUMN link TEXT NOT NULL DEFAULT ''");
  }
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const adminMobile = options.adminMobile || process.env.ADMIN_MOBILE;
  const adminPassword = options.adminPassword || process.env.ADMIN_PASSWORD;
  if (!get("SELECT id FROM users WHERE role='admin'")) {
    if (!/^\d{10}$/.test(adminMobile || '') || !adminPassword || adminPassword.length < 12) {
      throw new Error('Set ADMIN_MOBILE (10 digits) and ADMIN_PASSWORD (at least 12 characters) for the first startup.');
    }
    run("INSERT INTO users (mobile,name,password,role,last_activity,created_at) VALUES (?,?,?,'admin',?,?)",
      adminMobile, 'Admin', passwordHash(adminPassword), now(), now());
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'"], scriptSrc: ["'self'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"] } } }));
  app.use(express.json({ limit: '32kb' }));
  app.use((req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const requestOrigin = req.get('origin');
      const expected = origin || `${req.protocol}://${req.get('host')}`;
      if (requestOrigin !== expected) return res.status(403).json({ error: 'Invalid request origin.' });
    }
    next();
  });
  const attempts = new Map();
  function rateLimit(req, res, next) {
    const key = req.ip;
    const current = attempts.get(key);
    if (!current || current.until < Date.now()) attempts.set(key, { count: 1, until: Date.now() + 15 * 60000 });
    else if (++current.count > 30) return res.status(429).json({ error: 'Too many attempts. Please try again in 15 minutes.' });
    next();
  }
  function auth(req, res, next) {
    const cookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('session='));
    const session = cookie && cookie.slice(8);
    const user = session && get(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token=? AND s.expires>? AND (u.role!='worker' OR (u.blocked=0 AND u.deleted_at IS NULL))`, hash(session), now());
    if (!user) return res.status(401).json({ error: 'Please log in.' });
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
  app.get('/api/config', (req, res) => res.json({ plans, whatsapp }));
  app.post('/api/login', rateLimit, (req, res) => {
    const { mobile, password } = req.body;
    const user = typeof mobile === 'string' && get("SELECT * FROM users WHERE mobile=? AND role='worker' AND blocked=0 AND deleted_at IS NULL", mobile);
    if (!user || typeof password !== 'string' || password.length > 200 || !passwordMatches(password, user.password)) return res.status(401).json({ error: 'Mobile number or password is incorrect.' });
    const raw = token();
    run('INSERT INTO sessions VALUES (?,?,?)', hash(raw), user.id, new Date(Date.now() + 7 * 86400000).toISOString());
    res.cookie('session', raw, { httpOnly: true, secure: production, sameSite: 'strict', maxAge: 7 * 86400000, path: '/' });
    res.json({ role: 'worker' });
  });
  app.post('/api/admin/login', rateLimit, (req, res) => {
    const { mobile, password } = req.body;
    const user = typeof mobile === 'string' && get("SELECT * FROM users WHERE mobile=? AND role='admin'", mobile);
    if (!user || typeof password !== 'string' || password.length > 200 || !passwordMatches(password, user.password)) {
      return res.status(401).json({ error: 'Admin mobile number or password is incorrect.' });
    }
    const raw = token();
    run('INSERT INTO sessions VALUES (?,?,?)', hash(raw), user.id, new Date(Date.now() + 7 * 86400000).toISOString());
    res.cookie('session', raw, { httpOnly: true, secure: production, sameSite: 'strict', maxAge: 7 * 86400000, path: '/' });
    res.json({ role: 'admin' });
  });
  app.post('/api/register', rateLimit, (req, res) => {
    const { mobile, name, key, password, referral } = req.body;
    if (!/^\d{10}$/.test(mobile || '') || !text(name, 100) || !text(key, 100) || !strongWorkerPassword(password) || (referral && !text(referral, 100))) return res.status(400).json({ error: 'Use a valid name, mobile number, registration key, and a password of at least 8 characters with uppercase, lowercase, a number, and a symbol.' });
    if (get('SELECT id FROM users WHERE mobile=?', mobile)) return res.status(409).json({ error: 'This mobile number is already registered.' });
    const result = transaction(() => {
      const k = get("SELECT * FROM registration_keys WHERE key_hash=? AND kind='registration' AND used_at IS NULL", hash(key.trim()));
      if (!k) return { error: 'The key is invalid or has already been used.' };
      const ref = referral ? get("SELECT * FROM users WHERE referral_code=? AND role='worker'", referral.trim()) : null;
      if (referral && !ref) return { error: 'The referral code is invalid.' };
      const referralCode = crypto.randomBytes(6).toString('hex').toUpperCase();
      const created = now();
      const result = run("INSERT INTO users (mobile,name,password,plan,referral_code,referred_by,last_activity,created_at) VALUES (?,?,?,?,?,?,?,?)", mobile, name.trim(), passwordHash(password), k.plan, referralCode, ref ? ref.id : null, created, created);
      run('UPDATE registration_keys SET used_at=?,user_id=? WHERE id=?', created, Number(result.lastInsertRowid), k.id);
      run("INSERT INTO ledger (user_id,kind,amount,note,created_at) VALUES (?,'income',?,?,?)", Number(result.lastInsertRowid), k.plan * 100, 'Plan registration', created);
      if (ref) {
        const commission = Math.round(k.plan * 0.05);
        run('UPDATE users SET balance=balance+? WHERE id=?', commission, ref.id);
        run("INSERT INTO ledger (user_id,kind,amount,note,created_at) VALUES (?,'referral',?,?,?)", ref.id, commission * 100, `Referral: ${mobile}`, created);
      }
      return { ok: true };
    });
    if (result.error) return res.status(400).json(result);
    res.json(result);
  });
  app.post('/api/logout', auth, (req, res) => {
    const raw = req.headers.cookie.split(';').map(s => s.trim()).find(s => s.startsWith('session=')).slice(8);
    run('DELETE FROM sessions WHERE token=?', hash(raw));
    res.clearCookie('session', { path: '/' });
    res.json({ ok: true });
  });
  app.post('/api/advertiser/login', rateLimit, (req, res) => {
    const { email, password } = req.body;
    const advertiser = typeof email === 'string' && get('SELECT * FROM advertisers WHERE email=? OR business_name=?', email, email);
    if (!advertiser || typeof password !== 'string' || password.length > 200 || !passwordMatches(password, advertiser.password)) return res.status(401).json({ error: 'Email or password is incorrect.' });
    if (advertiser.status !== 'verified') return res.status(403).json({ error: 'Your account is pending verification. Please contact support.' });
    const raw = token();
    run('INSERT INTO sessions VALUES (?,?,?)', hash(raw), -advertiser.id, new Date(Date.now() + 7 * 86400000).toISOString());
    res.cookie('session', raw, { httpOnly: true, secure: production, sameSite: 'strict', maxAge: 7 * 86400000, path: '/' });
    res.json({ role: 'advertiser' });
  });
  app.post('/api/advertiser/register', rateLimit, (req, res) => {
    const { business_name, email, phone, adv_key } = req.body;
    if (!text(business_name, 100) || !text(email, 100) || !/^\d{10}$/.test(phone || '') || !text(adv_key, 100)) {
      return res.status(400).json({ error: 'Please fill all fields correctly.' });
    }
    if (get('SELECT id FROM advertisers WHERE email=?', email)) return res.status(409).json({ error: 'This email is already registered.' });
    const keyFound = get('SELECT * FROM registration_keys WHERE key_hash=? AND kind=?', hash(adv_key.trim()), 'advertiser');
    if (!keyFound) return res.status(400).json({ error: 'Invalid advertiser key. Please contact admin.' });
    const created = now();
    const result = run('INSERT INTO advertisers (email, business_name, phone, password, adv_key, created_at) VALUES (?,?,?,?,?,?)', 
      email.trim(), business_name.trim(), phone, keyFound.password, adv_key.trim(), created);
    res.json({ ok: true, message: 'Registration successful. Please login with your credentials.' });
  });
  app.post('/api/password', auth, (req, res) => {
    const { current, password } = req.body;
    const validNewPassword = req.user.role === 'worker'
      ? strongWorkerPassword(password)
      : typeof password === 'string' && password.length >= 12 && password.length <= 200;
    if (typeof current !== 'string' || current.length > 200 || !passwordMatches(current, req.user.password) || !validNewPassword) {
      const passwordRequirement = req.user.role === 'worker'
        ? 'a password with at least 8 characters, uppercase, lowercase, a number, and a symbol.'
        : 'a password with at least 12 characters.';
      return res.status(400).json({ error: `Enter the correct current password and ${passwordRequirement}` });
    }
    transaction(() => {
      run('UPDATE users SET password=?,must_change_password=0 WHERE id=?', passwordHash(password), req.user.id);
      run('DELETE FROM sessions WHERE user_id=?', req.user.id);
    });
    res.clearCookie('session', { path: '/' });
    res.json({ ok: true });
  });
  app.get('/api/me', auth, (req, res) => {
    const { id, mobile, name, role, plan, balance, referral_code, last_activity, notice, must_change_password } = req.user;
    res.json({ id, mobile, name, role, plan, balance, referral_code, last_activity, notice, must_change_password: Boolean(must_change_password), expired: role === 'worker' && expired(req.user) });
  });
  app.get('/api/worker', auth, worker, (req, res) => {
    const user = req.user;
    res.json({
      tasks: all(`SELECT t.*,s.id AS submission_id,s.status,s.note FROM tasks t LEFT JOIN submissions s ON s.task_id=t.id AND s.user_id=? WHERE t.plan=? AND t.date=? ORDER BY t.id`, user.id, user.plan, today()),
      ledger: all('SELECT kind,amount,note,created_at FROM ledger WHERE user_id=? AND kind!=? ORDER BY id DESC LIMIT 100', user.id, 'income').map(l => ({ ...l, amount: l.amount / 100 })),
      withdrawals: all('SELECT id,amount,method,status,note,created_at FROM withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 100', user.id),
      referrals: all('SELECT name,created_at FROM users WHERE referred_by=? ORDER BY id DESC', user.id),
      webinars: all(`SELECT w.id,w.title,w.starts_at,CASE WHEN r.status='approved' THEN w.link ELSE NULL END AS link,r.status
        FROM webinars w LEFT JOIN webinar_requests r ON r.webinar_id=w.id AND r.user_id=? ORDER BY w.starts_at DESC`, user.id)
    });
  });
  app.post('/api/renew', auth, worker, (req, res) => {
    if (!expired(req.user)) return res.status(400).json({ error: 'Your account is already active.' });
    if (!text(req.body.key, 100)) return res.status(400).json({ error: 'Enter a renewal key.' });
    const result = transaction(() => {
      const k = get("SELECT * FROM registration_keys WHERE key_hash=? AND kind='renewal' AND user_id=? AND used_at IS NULL", hash(req.body.key.trim()), req.user.id);
      if (!k) return false;
      run('UPDATE registration_keys SET used_at=? WHERE id=?', now(), k.id);
      run('UPDATE users SET last_activity=? WHERE id=?', now(), req.user.id);
      run("INSERT INTO ledger (user_id,kind,amount,note,created_at) VALUES (?,'income',?,'Plan renewal',?)", req.user.id, req.user.plan * 30, now());
      return true;
    });
    if (!result) return res.status(400).json({ error: 'The key is invalid, already used, or not valid for this account.' });
    res.json({ ok: true });
  });
  app.post('/api/tasks/:id/submit', auth, worker, active, upload.single('screenshot'), (req, res) => {
    const task = get('SELECT * FROM tasks WHERE id=? AND plan=? AND date=?', req.params.id, req.user.plan, today());
    if (!task) return res.status(404).json({ error: 'No task found for today.' });
    if (task.screenshot && !req.file) return res.status(400).json({ error: 'A screenshot is required.' });
    if (get('SELECT id FROM submissions WHERE task_id=? AND user_id=?', task.id, req.user.id)) return res.status(409).json({ error: 'This task has already been submitted.' });
    if (req.file && !['image/png', 'image/jpeg', 'image/webp'].includes(req.file.mimetype)) return res.status(400).json({ error: 'Upload a PNG, JPEG, or WebP file.' });
    const extensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
    const file = req.file ? `${token()}.${extensions[req.file.mimetype]}` : null;
    if (file) fs.writeFileSync(path.join(dir, file), req.file.buffer, { flag: 'wx' });
    try {
      run('INSERT INTO submissions (task_id,user_id,screenshot,submitted_at) VALUES (?,?,?,?)', task.id, req.user.id, file, now());
    } catch (error) {
      if (file) fs.unlinkSync(path.join(dir, file));
      throw error;
    }
    res.json({ ok: true });
  });
  app.post('/api/withdrawals', auth, worker, (req, res) => {
    const amount = Number(req.body.amount);
    const { method, details } = req.body;
    if (!integer(amount) || amount < 1000 || !['UPI', 'bank'].includes(method) || !text(details, 300)) return res.status(400).json({ error: 'Enter an amount of at least ₹1,000, a payment method, and valid details.' });
    const result = transaction(() => {
      const current = get('SELECT balance FROM users WHERE id=?', req.user.id);
      if (current.balance < amount) return false;
      run('UPDATE users SET balance=balance-? WHERE id=?', amount, req.user.id);
      run('INSERT INTO withdrawals (user_id,amount,method,details,created_at) VALUES (?,?,?,?,?)', req.user.id, amount, method, details.trim(), now());
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Insufficient balance.' });
    res.json({ ok: true });
  });
  app.post('/api/webinars/:id/request', auth, worker, (req, res) => {
    if (!get('SELECT id FROM webinars WHERE id=?', req.params.id)) return res.status(404).json({ error: 'Webinar not found.' });
    if (get('SELECT id FROM webinar_requests WHERE webinar_id=? AND user_id=?', req.params.id, req.user.id)) return res.status(409).json({ error: 'A request already exists.' });
    run('INSERT INTO webinar_requests (webinar_id,user_id,created_at) VALUES (?,?,?)', req.params.id, req.user.id, now());
    res.json({ ok: true });
  });

  app.get('/api/admin', auth, admin, (req, res) => {
    const users = all(`SELECT u.id,u.mobile,u.name,u.plan,u.balance,u.last_activity,u.notice,u.created_at,u.blocked,
      (SELECT COUNT(*) FROM submissions s JOIN tasks t ON t.id=s.task_id WHERE s.user_id=u.id AND t.date=?) AS submitted_today
      FROM users u WHERE u.role='worker' AND u.deleted_at IS NULL ORDER BY u.id DESC`, today()).map(u => ({ ...u, expired: expired(u) }));
    const summary = get(`SELECT
      COALESCE(SUM(CASE WHEN kind='income' THEN amount ELSE 0 END),0) AS income,
      COALESCE(SUM(CASE WHEN kind='payout' THEN amount ELSE 0 END),0) AS payout,
      COALESCE(SUM(CASE WHEN kind='income' AND date(datetime(created_at,'+5 hours','+30 minutes'))=? THEN amount ELSE 0 END),0) AS income_today,
      COALESCE(SUM(CASE WHEN kind='payout' AND date(datetime(created_at,'+5 hours','+30 minutes'))=? THEN amount ELSE 0 END),0) AS payout_today,
      COALESCE(SUM(CASE WHEN kind='task' AND date(datetime(created_at,'+5 hours','+30 minutes'))=? THEN amount ELSE 0 END),0) AS task_rewards_today,
      COALESCE(SUM(CASE WHEN kind='income' AND substr(datetime(created_at,'+5 hours','+30 minutes'),1,7)=substr(?,1,7) THEN amount ELSE 0 END),0) AS income_month,
      COALESCE(SUM(CASE WHEN kind='payout' AND substr(datetime(created_at,'+5 hours','+30 minutes'),1,7)=substr(?,1,7) THEN amount ELSE 0 END),0) AS payout_month
      FROM ledger`, today(), today(), today(), today(), today());
    const reviews = get("SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN status='approved' THEN 1 ELSE 0 END),0) AS approved,COALESCE(SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END),0) AS pending FROM submissions");
    for (const key of Object.keys(summary)) summary[key] /= 100;
    res.json({
      users, summary, reviews, pendingWithdrawals: get("SELECT COUNT(*) AS count FROM withdrawals WHERE status='pending'").count,
      keys: all(`SELECT k.id,k.key_text AS key,k.kind,k.plan,k.created_at,k.used_at,u.name,u.mobile
        FROM registration_keys k LEFT JOIN users u ON u.id=k.user_id ORDER BY k.id DESC`),
      tasks: all('SELECT * FROM tasks ORDER BY date DESC,id DESC LIMIT 200'),
      submissions: all(`SELECT s.id,s.status,s.note,s.screenshot IS NOT NULL AS has_screenshot,s.submitted_at,t.title,t.date,t.reward,u.name,u.mobile
        FROM submissions s JOIN tasks t ON t.id=s.task_id JOIN users u ON u.id=s.user_id ORDER BY s.id DESC LIMIT 300`),
      withdrawals: all(`SELECT w.*,u.name,u.mobile,u.plan FROM withdrawals w JOIN users u ON u.id=w.user_id ORDER BY w.id DESC LIMIT 300`),
      webinars: all('SELECT * FROM webinars ORDER BY id DESC'),
      webinarRequests: all(`SELECT r.*,w.title,u.name,u.mobile FROM webinar_requests r JOIN webinars w ON w.id=r.webinar_id JOIN users u ON u.id=r.user_id ORDER BY r.id DESC LIMIT 300`),
      ledger: all('SELECT l.*,u.mobile FROM ledger l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 300').map(l => ({ ...l, amount: l.amount / 100 }))
    });
  });
  app.post('/api/admin/keys', auth, admin, (req, res) => {
    const { kind } = req.body;
    const count = kind === 'registration' ? Number(req.body.count ?? 1) : 1;
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      return res.status(400).json({ error: 'Choose a key count between 1 and 100.' });
    }
    let plan = planFor(req.body.plan);
    let user = null;
    if (kind === 'renewal') {
      user = get("SELECT * FROM users WHERE mobile=? AND role='worker'", req.body.mobile);
      if (!user || !expired(user)) return res.status(400).json({ error: 'Enter the mobile number of a valid inactive worker.' });
      plan = planFor(user.plan);
    } else if (kind !== 'registration') return res.status(400).json({ error: 'Invalid key type.' });
    if (!plan) return res.status(400).json({ error: 'Choose a valid plan.' });
    const keys = [];
    db.exec('BEGIN');
    try {
      for (let i = 0; i < count; i++) {
        const key = token();
        run('INSERT INTO registration_keys (key_hash,kind,plan,user_id,password,key_text,created_at) VALUES (?,?,?,?,?,?,?)', hash(key), kind, plan.price, user ? user.id : null, null, key, now());
        keys.push({ key });
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    res.json({
      key: keys.length === 1 ? keys[0].key : undefined,
      keys,
      count: keys.length,
      amount: kind === 'renewal' ? plan.price * 30 / 100 : plan.price
    });
  });
  app.post('/api/admin/tasks', auth, admin, (req, res) => {
    const { date, title, instructions, screenshot } = req.body;
    const submittedLink = req.body.link === undefined ? '' : req.body.link;
    const link = typeof submittedLink === 'string' ? submittedLink.trim() : null;
    const validLink = link !== null && link.length <= 2048 &&
      (!link || (URL.canParse(link) && new URL(link).protocol === 'https:'));
    const plan = planFor(req.body.plan);
    const reward = Number(req.body.reward);
    if (!plan || !/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date < today() || !text(title, 120) || !text(instructions, 2000) || !integer(reward) || reward < 1 || typeof screenshot !== 'boolean' || !validLink) return res.status(400).json({ error: 'Enter a valid plan, today or a future date, task details, rate, and optional HTTPS link.' });
    if (plan.price === 999 && reward !== 10) return res.status(400).json({ error: 'Each task in the ₹999 plan must have a ₹10 rate.' });
    const existing = get('SELECT COUNT(*) AS count,COALESCE(SUM(reward),0) AS total FROM tasks WHERE date=? AND plan=?', date, plan.price);
    if (existing.count >= plan.tasks || existing.total + reward > plan.daily) return res.status(400).json({ error: 'This exceeds the plan daily task count or earnings limit.' });
    run('INSERT INTO tasks (date,plan,title,instructions,reward,screenshot,link) VALUES (?,?,?,?,?,?,?)', date, plan.price, title.trim(), instructions.trim(), reward, screenshot ? 1 : 0, link);
    res.json({ ok: true });
  });
  app.post('/api/admin/tasks/:id/delete', auth, admin, (req, res) => {
    const task = get('SELECT id FROM tasks WHERE id=?', req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (get('SELECT id FROM submissions WHERE task_id=? LIMIT 1', task.id)) return res.status(400).json({ error: 'A task with submissions cannot be deleted.' });
    run('DELETE FROM tasks WHERE id=?', task.id);
    res.json({ ok: true });
  });
  app.post('/api/admin/submissions/:id', auth, admin, (req, res) => {
    const { status, note = '' } = req.body;
    if (!['approved', 'rejected'].includes(status) || typeof note !== 'string' || note.length > 500) return res.status(400).json({ error: 'Choose a valid decision and note.' });
    const result = transaction(() => {
      const s = get('SELECT s.*,t.reward FROM submissions s JOIN tasks t ON t.id=s.task_id WHERE s.id=?', req.params.id);
      if (!s || s.status !== 'pending') return false;
      run('UPDATE submissions SET status=?,note=?,reviewed_at=? WHERE id=?', status, note.trim(), now(), s.id);
      if (status === 'approved') {
        const user = get('SELECT * FROM users WHERE id=?', s.user_id);
        run('UPDATE users SET balance=balance+?,last_activity=? WHERE id=?', s.reward, expired(user) ? user.last_activity : now(), s.user_id);
        run("INSERT INTO ledger (user_id,kind,amount,note,created_at) VALUES (?,'task',?,?,?)", s.user_id, s.reward * 100, `Task #${s.task_id}`, now());
      }
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Request not found or already reviewed.' });
    res.json({ ok: true });
  });
  app.get('/api/admin/submissions/:id/screenshot', auth, admin, (req, res) => {
    const s = get('SELECT screenshot FROM submissions WHERE id=?', req.params.id);
    if (!s || !s.screenshot) return res.status(404).json({ error: 'Screenshot not found.' });
    res.set('Content-Disposition', 'inline');
    res.sendFile(path.join(dir, s.screenshot));
  });
  app.post('/api/admin/withdrawals/:id', auth, admin, (req, res) => {
    const { status, note = '' } = req.body;
    if (!['paid', 'rejected'].includes(status) || typeof note !== 'string' || note.length > 500) return res.status(400).json({ error: 'Choose a valid decision and note.' });
    const result = transaction(() => {
      const w = get('SELECT * FROM withdrawals WHERE id=?', req.params.id);
      if (!w || w.status !== 'pending') return false;
      run('UPDATE withdrawals SET status=?,note=?,reviewed_at=? WHERE id=?', status, note.trim(), now(), w.id);
      if (status === 'rejected') run('UPDATE users SET balance=balance+? WHERE id=?', w.amount, w.user_id);
      else run("INSERT INTO ledger (user_id,kind,amount,note,created_at) VALUES (?,'payout',?,?,?)", w.user_id, w.amount * 100, `Withdrawal #${w.id}`, now());
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Request not found or already reviewed.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/users/:id/notice', auth, admin, (req, res) => {
    if (typeof req.body.notice !== 'string' || req.body.notice.length > 500) return res.status(400).json({ error: 'Keep the notice under 500 characters.' });
    const result = run("UPDATE users SET notice=? WHERE id=? AND role='worker'", req.body.notice.trim(), req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Worker not found.' });
    res.json({ ok: true });
  });
  app.post('/api/admin/users/:id/reset-password', auth, admin, (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1) return res.status(404).json({ error: 'Worker not found.' });
    const user = get("SELECT id FROM users WHERE id=? AND role='worker' AND deleted_at IS NULL", userId);
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    const password = temporaryPassword();
    transaction(() => {
      run('UPDATE users SET password=?,must_change_password=1 WHERE id=?', passwordHash(password), userId);
      run('DELETE FROM sessions WHERE user_id=?', userId);
    });
    res.json({ temporaryPassword: password });
  });
  app.post('/api/admin/users/:id/block', auth, admin, (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1 || typeof req.body.blocked !== 'boolean') {
      return res.status(400).json({ error: 'Choose whether to block or unblock this worker.' });
    }
    const user = get("SELECT id FROM users WHERE id=? AND role='worker' AND deleted_at IS NULL", userId);
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    transaction(() => {
      run('UPDATE users SET blocked=? WHERE id=?', req.body.blocked ? 1 : 0, userId);
      if (req.body.blocked) run('DELETE FROM sessions WHERE user_id=?', userId);
    });
    res.json({ ok: true });
  });
  app.post('/api/admin/users/:id/delete', auth, admin, (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isSafeInteger(userId) || userId < 1) return res.status(404).json({ error: 'Worker not found.' });
    const user = get("SELECT id FROM users WHERE id=? AND role='worker' AND deleted_at IS NULL", userId);
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    transaction(() => {
      run("UPDATE users SET blocked=1,deleted_at=?,notice='' WHERE id=?", now(), userId);
      run('DELETE FROM sessions WHERE user_id=?', userId);
    });
    res.json({ ok: true });
  });
  app.post('/api/admin/webinars', auth, admin, (req, res) => {
    const { title, starts_at, link } = req.body;
    let url;
    try { url = new URL(link); } catch { return res.status(400).json({ error: 'Enter a valid HTTPS webinar link.' }); }
    if (!text(title, 120) || !text(starts_at, 100) || !Number.isFinite(Date.parse(starts_at)) || url.protocol !== 'https:') return res.status(400).json({ error: 'Enter a valid title, time, and HTTPS link.' });
    run('INSERT INTO webinars (title,starts_at,link) VALUES (?,?,?)', title.trim(), new Date(starts_at).toISOString(), url.href);
    res.json({ ok: true });
  });
  app.post('/api/admin/webinar-requests/:id', auth, admin, (req, res) => {
    const { status } = req.body;
    if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Choose a valid decision.' });
    const result = transaction(() => {
      const r = get('SELECT * FROM webinar_requests WHERE id=?', req.params.id);
      if (!r || r.status !== 'pending') return false;
      run('UPDATE webinar_requests SET status=?,reviewed_at=? WHERE id=?', status, now(), r.id);
      if (status === 'approved') run("INSERT INTO ledger (user_id,kind,amount,note,created_at) VALUES (?,'income',9900,?,?)", r.user_id, `Webinar #${r.webinar_id}`, now());
      return true;
    });
    if (!result) return res.status(400).json({ error: 'Request not found or already reviewed.' });
    res.json({ ok: true });
  });

  app.get('/api/admin/earnings/daily', auth, admin, (req, res) => {
    const days = Number(req.query.days) || 30;
    const dailyEarnings = all(`
      SELECT 
        date(datetime(created_at,'+5 hours','+30 minutes')) AS date,
        COALESCE(SUM(CASE WHEN kind='task' THEN amount ELSE 0 END),0) AS task_earnings,
        COALESCE(SUM(CASE WHEN kind='income' THEN amount ELSE 0 END),0) AS registrations,
        COALESCE(SUM(CASE WHEN kind='referral' THEN amount ELSE 0 END),0) AS referrals,
        COALESCE(SUM(CASE WHEN kind='payout' THEN amount ELSE 0 END),0) AS payouts
      FROM ledger
      WHERE datetime(created_at,'+5 hours','+30 minutes') >= datetime('now','-' || ? || ' days','+5 hours','+30 minutes')
      GROUP BY date(datetime(created_at,'+5 hours','+30 minutes'))
      ORDER BY date DESC
    `, days).map(d => ({
      date: d.date,
      task_earnings: d.task_earnings / 100,
      registrations: d.registrations / 100,
      referrals: d.referrals / 100,
      payouts: d.payouts / 100,
      total_earnings: (d.task_earnings + d.registrations + d.referrals) / 100,
      net: (d.task_earnings + d.registrations + d.referrals - d.payouts) / 100
    }));
    res.json({ dailyEarnings });
  });

  app.get('/api/admin/earnings/monthly', auth, admin, (req, res) => {
    const months = Number(req.query.months) || 12;
    const monthlyEarnings = all(`
      SELECT 
        substr(datetime(created_at,'+5 hours','+30 minutes'),1,7) AS month,
        COALESCE(SUM(CASE WHEN kind='task' THEN amount ELSE 0 END),0) AS task_earnings,
        COALESCE(SUM(CASE WHEN kind='income' THEN amount ELSE 0 END),0) AS registrations,
        COALESCE(SUM(CASE WHEN kind='referral' THEN amount ELSE 0 END),0) AS referrals,
        COALESCE(SUM(CASE WHEN kind='payout' THEN amount ELSE 0 END),0) AS payouts,
        COUNT(DISTINCT CASE WHEN kind='income' THEN 1 END) AS new_registrations
      FROM ledger
      WHERE datetime(created_at,'+5 hours','+30 minutes') >= datetime('now','-' || ? || ' months','+5 hours','+30 minutes')
      GROUP BY substr(datetime(created_at,'+5 hours','+30 minutes'),1,7)
      ORDER BY month DESC
    `, months).map(m => ({
      month: m.month,
      task_earnings: m.task_earnings / 100,
      registrations: m.registrations / 100,
      referrals: m.referrals / 100,
      payouts: m.payouts / 100,
      new_registrations: m.new_registrations,
      total_earnings: (m.task_earnings + m.registrations + m.referrals) / 100,
      net: (m.task_earnings + m.registrations + m.referrals - m.payouts) / 100
    }));
    res.json({ monthlyEarnings });
  });

  app.get('/api/admin/worker/:id/earnings', auth, admin, (req, res) => {
    const user = get("SELECT id,mobile,name,plan,balance FROM users WHERE id=? AND role='worker'", req.params.id);
    if (!user) return res.status(404).json({ error: 'Worker not found.' });
    
    const dailyEarnings = all(`
      SELECT 
        date(datetime(created_at,'+5 hours','+30 minutes')) AS date,
        COALESCE(SUM(CASE WHEN kind='task' THEN amount ELSE 0 END),0) AS earned,
        COALESCE(SUM(CASE WHEN kind='payout' THEN amount ELSE 0 END),0) AS withdrawn
      FROM ledger
      WHERE user_id=? AND kind IN ('task','payout')
      GROUP BY date(datetime(created_at,'+5 hours','+30 minutes'))
      ORDER BY date DESC
      LIMIT 90
    `, user.id).map(d => ({
      date: d.date,
      earned: d.earned / 100,
      withdrawn: d.withdrawn / 100
    }));

    const monthlyEarnings = all(`
      SELECT 
        substr(datetime(created_at,'+5 hours','+30 minutes'),1,7) AS month,
        COALESCE(SUM(CASE WHEN kind='task' THEN amount ELSE 0 END),0) AS earned,
        COALESCE(SUM(CASE WHEN kind='payout' THEN amount ELSE 0 END),0) AS withdrawn
      FROM ledger
      WHERE user_id=? AND kind IN ('task','payout')
      GROUP BY substr(datetime(created_at,'+5 hours','+30 minutes'),1,7)
      ORDER BY month DESC
      LIMIT 24
    `, user.id).map(m => ({
      month: m.month,
      earned: m.earned / 100,
      withdrawn: m.withdrawn / 100
    }));

    res.json({ user, dailyEarnings, monthlyEarnings });
  });

  app.get('/admin', (req, res) => {
    const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('session='));
    const session = cookie && cookie.slice(8);
    const user = session && get("SELECT u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?", hash(session), now());
    const page = user && user.role === 'admin' ? 'index.html' : 'admin.html';
    res.set('Cache-Control', 'no-store').sendFile(path.join(__dirname, 'public', page));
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
  const { app } = createApp();
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  app.listen(port, host, () => console.log(`Listening on http://${host}:${port}`));
}
module.exports = { createApp, plans, expired };
