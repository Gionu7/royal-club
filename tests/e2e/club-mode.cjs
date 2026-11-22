// End-to-end test of club mode with three people (admin, trainee coach, parent)
// on three browsers, against a fake Supabase that lives in this test process and
// applies the same role rules as supabase/schema.sql.
//
// Needs Playwright with Chromium. Run:
//   npm start                       (in one terminal)
//   node tests/e2e/club-mode.cjs    (in another; screenshots go to ./e2e-shots/club-mode)
const { chromium } = require('playwright');
const crypto = require('crypto');

const OUT = process.argv[2] || require('path').join(process.cwd(), 'e2e-shots', 'club-mode');
require('fs').mkdirSync(OUT, { recursive: true });
const BASE = process.env.APP_URL || 'http://localhost:8080/index.html';

// ---------------------------------------------------------------- fake server
const db = { users: [], profiles: [], invites: [], activities: [], plans: [], players: [], runs: [], notes: [] };
const roleOf = (uid) => db.profiles.find((p) => p.id === uid)?.role || 'none';
const READ = {
  profiles: (r, uid, row) => row.id === uid || r === 'admin',
  invites: (r) => r === 'admin',
  activities: (r) => ['admin', 'coach', 'viewer'].includes(r),
  plans: (r) => ['admin', 'coach', 'viewer'].includes(r),
  players: (r) => ['admin', 'coach'].includes(r),
  runs: (r) => ['admin', 'coach'].includes(r),
  notes: (r) => ['admin', 'coach'].includes(r),
};
const WRITE = {
  insert: {
    invites: (r) => r === 'admin',
    activities: (r) => r === 'admin',
    plans: (r) => r === 'admin',
    players: (r) => r === 'admin',
    runs: (r) => ['admin', 'coach'].includes(r),
    notes: (r, uid, row) => r === 'admin' || (r === 'coach' && row.created_by === uid),
  },
  update: {
    profiles: (r) => r === 'admin',
    invites: (r) => r === 'admin',
    activities: (r) => r === 'admin',
    plans: (r) => r === 'admin',
    players: (r) => r === 'admin',
    runs: (r) => ['admin', 'coach'].includes(r),
    notes: (r, uid, row) => r === 'admin' || (r === 'coach' && row.created_by === uid),
  },
  delete: {
    profiles: (r) => r === 'admin',
    invites: (r) => r === 'admin',
    activities: (r) => r === 'admin',
    plans: (r) => r === 'admin',
    players: (r) => r === 'admin',
    runs: (r) => r === 'admin',
    notes: (r, uid, row) => r === 'admin' || (r === 'coach' && row.created_by === uid),
  },
};
const denied = { code: '42501', message: 'new row violates row-level security policy' };
let refused = 0;
let signUps = 0;
const myPlan = () => db.plans.find((p) => p.data.templateId === 'u7-60');

function createUser(email, password, name = '') {
  email = email.toLowerCase();
  if (db.users.find((u) => u.email === email)) return { error: { message: 'User already registered' } };
  const user = { id: crypto.randomUUID(), email, password };
  db.users.push(user);
  const inv = db.invites.find((i) => i.email === email);
  db.profiles.push({ id: user.id, email, name: inv?.name || name, role: inv?.role || 'pending', created_at: new Date().toISOString() });
  db.invites = db.invites.filter((i) => i.email !== email);
  return { user: { id: user.id, email } };
}

// The two account functions in supabase/schema.sql.
function rpc(name, a, uid) {
  if (roleOf(uid) !== 'admin') return { error: { code: '42501', message: 'only admins' } };
  if ((a.p_password || '').length < 8) return { error: { code: '22023', message: 'password too short' } };
  if (name === 'create_account') {
    const email = String(a.p_login || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: { code: '22023', message: 'invalid login' } };
    const u = db.users.find((x) => x.email === email);
    if (u) {
      if (u.id === uid) return { error: { code: '22023', message: 'that is your own account' } };
      const prof = db.profiles.find((x) => x.id === u.id);
      prof.role = a.p_role;
      if (a.p_name) prof.name = a.p_name;
      return { data: { id: u.id, existed: true } };
    }
    db.invites = db.invites.filter((i) => i.email !== email);
    db.invites.push({ email, name: a.p_name || '', role: a.p_role });
    return { data: { id: createUser(email, a.p_password, a.p_name).user.id, existed: false } };
  }
  if (name === 'set_password') {
    const u = db.users.find((x) => x.id === a.p_user);
    if (!u) return { error: { code: 'P0002', message: 'no such account' } };
    u.password = a.p_password;
    return { data: null };
  }
  return { error: { code: 'PGRST202', message: 'Could not find the function' } };
}

function handle(op) {
  if (op.t === 'signIn') {
    const u = db.users.find((x) => x.email === op.email.toLowerCase() && x.password === op.password);
    return u ? { data: { user: { id: u.id, email: u.email }, session: { access_token: u.id, user: { id: u.id, email: u.email } } } } : { error: { message: 'Invalid login credentials' } };
  }
  if (op.t === 'signUp') {
    signUps++;
    const r = createUser(op.email, op.password, op.name);
    if (r.error) return { error: r.error };
    return { data: { user: r.user, session: { access_token: r.user.id, user: r.user } } };
  }
  if (op.t === 'rpc') return rpc(op.name, op.args || {}, op.token);
  if (op.t === 'updateUser') {
    const u = db.users.find((x) => x.id === op.token);
    if (!u) return { error: { message: 'no session' } };
    u.password = op.password;
    return { data: { user: { id: u.id } } };
  }
  // database
  const uid = op.token;
  const r = roleOf(uid);
  const table = db[op.table];
  const match = (row) => op.filters.every(([kind, col, val]) => (kind === 'eq' ? row[col] === val : val.includes(row[col])));
  const key = op.table === 'invites' ? 'email' : 'id';
  if (op.op === 'select') {
    if (!uid) return { error: denied };
    let rows = table.filter((row) => READ[op.table](r, uid, row) && match(row));
    rows = rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => op.cols === '*' || op.cols.split(',').includes(k))));
    if (op.single) return { data: rows[0] || null };
    return { data: structuredClone(rows) };
  }
  if (op.op === 'upsert' || op.op === 'insert') {
    for (const raw of [].concat(op.payload)) {
      const existing = table.find((x) => x[key] === raw[key]);
      const row = existing ? { ...existing, ...raw } : { created_by: uid, ...raw, updated_by: uid };
      const ok = existing ? WRITE.update[op.table]?.(r, uid, existing) : WRITE.insert[op.table]?.(r, uid, row);
      if (!ok) {
        refused++;
        return { error: denied };
      }
      if (existing) Object.assign(existing, raw, { updated_by: uid });
      else table.push(row);
    }
    return { data: null };
  }
  if (op.op === 'update') {
    for (const row of table.filter(match)) if (WRITE.update[op.table]?.(r, uid, row)) Object.assign(row, op.payload);
    return { data: null };
  }
  if (op.op === 'delete') {
    db[op.table] = table.filter((row) => !(match(row) && WRITE.delete[op.table]?.(r, uid, row)));
    return { data: null };
  }
  return { error: { message: 'unknown op' } };
}

// ---------------------------------------------------------------- fake browser library
const FAKE_LIB = `
const call = (op) => window.__fakeSb(op);
export function createClient(url, key, opts = {}) {
  const auth = opts.auth || {};
  const store = auth.storageKey || 'sb';
  let mem = null;
  const getS = () => (auth.persistSession === false ? mem : JSON.parse(localStorage.getItem(store) || 'null'));
  const setS = (s) => { if (auth.persistSession === false) mem = s; else if (s) localStorage.setItem(store, JSON.stringify(s)); else localStorage.removeItem(store); };
  function q(table) {
    const st = { table, op: 'select', cols: '*', filters: [], single: false, payload: null };
    const b = {
      select(cols) { st.cols = cols || '*'; return b; },
      eq(c, v) { st.filters.push(['eq', c, v]); return b; },
      in(c, v) { st.filters.push(['in', c, v]); return b; },
      maybeSingle() { st.single = true; return b; },
      upsert(p) { st.op = 'upsert'; st.payload = p; return b; },
      insert(p) { st.op = 'insert'; st.payload = p; return b; },
      update(p) { st.op = 'update'; st.payload = p; return b; },
      delete() { st.op = 'delete'; return b; },
      then(res, rej) {
        if (window.__offline) return Promise.resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } }).then(res, rej);
        return call({ ...st, t: 'db', token: getS()?.access_token || null }).then((r) => ({ data: r.data ?? null, error: r.error || null })).then(res, rej);
      },
    };
    return b;
  }
  return {
    from: q,
    async rpc(name, args) {
      if (window.__offline) return { data: null, error: { message: 'TypeError: Failed to fetch' } };
      const r = await call({ t: 'rpc', name, args, token: getS()?.access_token || null });
      return { data: r.data ?? null, error: r.error || null };
    },
    auth: {
      async getSession() { return { data: { session: getS() } }; },
      async signInWithPassword({ email, password }) { const r = await call({ t: 'signIn', email, password }); if (!r.error) setS(r.data.session); return { data: r.data || {}, error: r.error || null }; },
      async signUp({ email, password, options }) { const r = await call({ t: 'signUp', email, password, name: options?.data?.name }); return { data: r.data || {}, error: r.error || null }; },
      async signOut() { setS(null); return { error: null }; },
      async updateUser({ password }) { const r = await call({ t: 'updateUser', token: getS()?.access_token, password }); return { data: r.data, error: r.error || null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    },
  };
}`;

const CONFIG = `export const CLUB_MODE = true;
export const SUPABASE_URL = 'https://fake.supabase.test';
export const SUPABASE_ANON_KEY = 'anon';
export const USERNAME_DOMAIN = 'cont.royalclub.ro';
export const SUPABASE_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';`;

// ---------------------------------------------------------------- helpers
const errs = [];
const checks = [];
function check(name, ok, extra = '') {
  checks.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
}

async function person(browser, label) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, locale: 'ro-RO' });
  await ctx.exposeFunction('__fakeSb', (op) => handle(op));
  await ctx.route('**/js/config.js', (r) => r.fulfill({ contentType: 'application/javascript', body: CONFIG }));
  await ctx.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: FAKE_LIB }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errs.push(`${label}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errs.push(`${label} console: ${m.text()}`));
  return { ctx, page };
}

async function login(page, id, pw) {
  await page.goto(BASE);
  await page.waitForSelector('#login-id');
  await page.fill('#login-id', id);
  await page.fill('#login-pw', pw);
  await page.click('form[data-form="login"] button[type="submit"]');
  await page.waitForSelector('.tabbar, .login-card h1', { timeout: 10000 });
}

async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function settled(page) {
  await page.waitForTimeout(1000);
  await page.waitForFunction(() => document.querySelector('#sync-badge .sync')?.classList.contains('sync-synced'), null, { timeout: 10000 });
}

const tabs = (page) => page.$$eval('.tab', (x) => x.map((e) => e.textContent.trim()));

(async () => {
  // The club's first admin, created the way README tells them to.
  db.invites.push({ email: 'admin@club.ro', role: 'admin', name: 'Gionu' });
  createUser('admin@club.ro', 'parola-admin');

  const browser = await chromium.launch();
  const A = await person(browser, 'admin');
  const C = await person(browser, 'coach');
  const V = await person(browser, 'viewer');

  try {
    // ------------------------------------------------ admin
    await A.page.goto(BASE);
    await A.page.waitForSelector('#login-id');
    await A.page.screenshot({ path: `${OUT}/c1-login.png` });
    await A.page.fill('#login-id', 'admin@club.ro');
    await A.page.fill('#login-pw', 'greșită');
    await A.page.click('[data-act="show-password"]');
    check('the password can be shown while typing', (await A.page.$eval('#login-pw', (e) => e.type)) === 'text' && (await A.page.inputValue('#login-pw')) === 'greșită');
    await A.page.click('form[data-form="login"] button[type="submit"]');
    await A.page.waitForSelector('.error');
    check('wrong password is refused with a message', (await A.page.textContent('.error')).includes('nu sunt corecte'));

    await login(A.page, 'admin@club.ro', 'parola-admin');
    check('admin sees all four tabs', (await tabs(A.page)).length === 4, (await tabs(A.page)).join(', '));
    await A.page.click('.tab >> nth=1');
    await A.page.click('.tpl[data-id="u7-60"]');
    await A.page.fill('#plan-name', 'U7 · Marți');
    await A.page.click('.tab >> nth=3');
    await A.page.click('[data-act="toggle-bulk"]');
    await A.page.fill('#bulk-names', 'Andrei, 7\nMaria, 4\nLuca, 10');
    await A.page.click('[data-act="bulk-add"]');
    await until(() => myPlan()?.data.name === 'U7 · Marți' && db.players.length === 3);
    check('admin changes reach the club database', myPlan()?.data.name === 'U7 · Marți' && db.players.length === 3, `plans=${db.plans.length} players=${db.players.length}`);
    check('the club session “Primul antrenament” reaches the club database once', db.plans.filter((p) => p.data.name === 'Primul antrenament').length === 1, db.plans.map((p) => p.data.name).join(', '));

    await A.page.click('[data-to="options"]');
    await A.page.click('[data-to="accounts"]');
    await A.page.waitForSelector('.acc-row');
    await A.page.click('[data-act="gen-password"][data-for="acc-pw"]');
    const made = await A.page.inputValue('#acc-pw');
    await A.page.locator('form[data-form="new-account"]').screenshot({ path: `${OUT}/c2a-new-account-form.png` });
    check('“Generează” makes an easy password', /^[a-z]+-[a-z]+-\d\d$/.test(made) && made.length >= 8, made);
    for (const [name, loginId, pw, role] of [
      ['Ana (stagiar)', 'ana.stagiar', 'parola-ana', 'coach'],
      ['Ion (părinte)', 'ion.parinte', 'parola-ion', 'viewer'],
    ]) {
      await A.page.fill('#acc-name', name);
      await A.page.fill('#acc-login', loginId);
      await A.page.fill('#acc-pw', pw);
      await A.page.selectOption('#acc-role', role);
      await A.page.click('form[data-form="new-account"] button[type="submit"]');
      await A.page.waitForSelector('form[data-form="new-account"] .notice');
    }
    const cred = await A.page.textContent('.cred-list');
    check('the new login and password are shown to hand over', cred.includes('ion.parinte') && cred.includes('parola-ion'), cred);
    check('the login details can be copied', (await A.page.inputValue('#cred-out')).includes('Utilizator: ion.parinte'));
    await A.page.waitForFunction(() => document.querySelectorAll('.acc-row').length === 3);
    await A.page.screenshot({ path: `${OUT}/c2-accounts.png`, fullPage: true });
    check('admin creates a coach and a viewer with usernames', db.profiles.find((p) => p.email === 'ana.stagiar@cont.royalclub.ro')?.role === 'coach' && db.profiles.find((p) => p.email === 'ion.parinte@cont.royalclub.ro')?.role === 'viewer');
    check('admin is still logged in as admin after creating accounts', (await A.page.textContent('.acc-row:has-text("(tu)")')).includes('Gionu'));
    check('accounts are made by the database, not by public sign-up', signUps === 0, `signUps=${signUps}`);

    // The parent forgot the password: the admin gives a new one.
    await A.page.click('.acc-row:has-text("ion.parinte") [data-act="toggle-set-password"]');
    await A.page.fill('.acc-row:has-text("ion.parinte") input[name="password"]', 'scurt');
    await A.page.click('.acc-row:has-text("ion.parinte") form button[type="submit"]');
    await A.page.waitForSelector('.acc-row:has-text("ion.parinte") .error');
    await A.page.fill('.acc-row:has-text("ion.parinte") input[name="password"]', 'parola-noua-ion');
    await A.page.click('.acc-row:has-text("ion.parinte") form button[type="submit"]');
    await A.page.waitForSelector('.acc-row:has-text("ion.parinte") .notice');
    check('admin sets a new password for a parent', db.users.find((u) => u.email === 'ion.parinte@cont.royalclub.ro').password === 'parola-noua-ion');
    await A.page.locator('.acc-row:has-text("ion.parinte")').screenshot({ path: `${OUT}/c2b-new-password.png` });

    // ------------------------------------------------ coach
    // Ana used the app without login before: one session held, one note.
    await C.page.goto(BASE);
    await C.page.evaluate(() => localStorage.setItem('royalclub.v1', JSON.stringify({ plans: [], players: [{ id: 'old-p', name: 'Radu', number: '', group: '', about: '', archived: false, createdAt: 1 }], notes: [{ id: 'old-n', playerId: 'old-p', text: 'Pase bune', createdAt: 2 }], runs: [], activities: [], settings: { lang: 'ro' } })));
    await login(C.page, 'ana.stagiar', 'parola-ana');
    check('coach sees the club plan', (await C.page.textContent('.next-card h2')) === 'U7 · Marți');
    check('coach has a Players tab', (await tabs(C.page)).includes('Copii'));
    check('coach can start a session', (await C.page.$('.next-card [data-act="start-run"]')) !== null);
    await C.page.click('.next-card [data-to="plan"]');
    check('coach sees the plan read-only', (await C.page.$('#plan-name')) === null && (await C.page.$('.badge:has-text("Doar vizualizare")')) !== null);
    await C.page.screenshot({ path: `${OUT}/c3-coach-plan.png`, fullPage: true });
    await C.page.click('.tab >> nth=2');
    check('coach cannot add activities', (await C.page.$('[data-act="new-activity"]')) === null);
    await C.page.click('[data-to="options"]');
    const card = await C.page.textContent('#device-card').catch(() => '');
    check('coach is told about data left on the phone and can save it as a file', card.includes('Notițe: 1') && (await C.page.$('#device-card [data-act="export-device"]')) !== null && (await C.page.$('#device-card [data-act="upload-device"]')) === null, card.replace(/\s+/g, ' ').slice(0, 120));
    await C.page.screenshot({ path: `${OUT}/c3b-coach-device.png`, fullPage: true });
    await C.page.click('.tab >> nth=3');
    check('coach cannot add players', (await C.page.$('form[data-form="add-player"]')) === null);
    await C.page.click('.list-row:has-text("Andrei")');
    check('coach cannot edit a player', await C.page.$eval('#pl-name', (e) => e.disabled));
    await C.page.click('.tab >> nth=0');
    await C.page.click('.next-card [data-act="start-run"]');
    check('coach cannot add players during attendance', (await C.page.$('form[data-form="add-player-run"]')) === null);
    await C.page.click('[data-act="att-all"]');
    await C.page.click('.run-nav [data-act="run-next"]');
    await C.page.click('[data-act="open-notes"]');
    await C.page.click('.sheet .att:has-text("Maria")');
    await C.page.click('.sheet .chip >> nth=1');
    await C.page.click('[data-act="save-run-note"]');
    await C.page.click('.sheet-head button');
    await C.page.click('.seg-btn >> nth=-1');
    await C.page.click('.run-nav [data-act="run-next"]');
    check('coach cannot discard a session', (await C.page.$('[data-key="discard-run"]')) === null);
    await C.page.click('[data-act="finish-run"]');
    await until(() => db.runs[0]?.data.endedAt && db.notes.length === 1);
    check('the coach’s session and note reach the club', db.runs.length === 1 && db.runs[0].data.endedAt && db.notes.length === 1 && db.notes[0].created_by === db.profiles.find((p) => p.role === 'coach').id, `runs=${db.runs.length} notes=${db.notes.length}`);
    check('coach can delete their own note', (await C.page.$('.note [data-act="delete-note"]')) !== null);
    check('the database refused nothing from the coach', refused === 0, `refused=${refused}`);

    // ------------------------------------------------ viewer
    await login(V.page, 'ion.parinte', 'parola-noua-ion');
    const vt = await tabs(V.page);
    check('viewer has no Players tab', !vt.includes('Copii'), vt.join(', '));
    check('viewer sees the plan but cannot start it', (await V.page.textContent('.next-card h2')) === 'U7 · Marți' && (await V.page.$('[data-act="start-run"]')) === null);
    check('viewer has no past sessions or roster on Today', (await V.page.$('.list-row')) === null);
    const vState = await V.page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('royalclub.cloud.')))));
    check('viewer’s device holds no children’s data', vState.data.players.length === 0 && vState.data.notes.length === 0 && vState.data.runs.length === 0);
    await V.page.click('.next-card [data-to="plan"]');
    await V.page.click('[data-to="print"]');
    check('viewer can open the printable plan', (await V.page.$('.doc')) !== null && (await V.page.$('.checklist.cols')) === null);
    await V.page.screenshot({ path: `${OUT}/c4-viewer-today.png` });
    await V.page.click('.tab >> nth=0');
    await V.page.screenshot({ path: `${OUT}/c4-viewer-today.png`, fullPage: true });

    // ------------------------------------------------ admin sees the coach's work, offline edits sync later
    await A.page.click('.tab >> nth=0');
    await A.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await A.page.waitForSelector('.list-row:has-text("U7 · Marți")', { timeout: 10000 });
    check('admin sees the coach’s session on Today', true);
    await A.page.click('.tab >> nth=1');
    await A.page.click('.plan-card:has-text("U7 · Marți")');
    await A.page.evaluate(() => (window.__offline = true));
    await A.page.fill('#plan-name', 'U7 · Marți (offline)');
    await A.page.waitForFunction(() => document.querySelector('#sync-badge .sync')?.classList.contains('sync-offline'), null, { timeout: 10000 });
    check('offline edits are kept and the badge says offline', myPlan().data.name === 'U7 · Marți');
    await A.page.click('#sync-badge');
    const info = await A.page.textContent('#sync-info');
    check('tapping the dot says the change waits on the phone', info.includes('Nu există conexiune') && info.includes('așteaptă pe telefon: 1'), info.replace(/\s+/g, ' ').trim());
    await A.page.screenshot({ path: `${OUT}/c6-sync-offline.png` });
    await A.page.evaluate(() => {
      window.__offline = false;
      window.dispatchEvent(new Event('online'));
    });
    await settled(A.page);
    check('offline edit is sent when back online', myPlan().data.name === 'U7 · Marți (offline)');
    const info2 = await A.page.textContent('#sync-info');
    check('the open sync note updates to saved', info2.includes('Totul e salvat') && info2.includes('Ultima salvare în club'), info2.replace(/\s+/g, ' ').trim());
    await A.page.click('#sync-info [data-act="sync-info"]');

    // ------------------------------------------------ admin sends the phone's old data to the club
    await A.page.evaluate(() => localStorage.setItem('royalclub.v1', JSON.stringify({ plans: [], players: [{ id: 'old-a', name: 'Vechi', number: '', group: '', about: '', archived: false, createdAt: 1 }], notes: [], runs: [], activities: [], settings: { lang: 'ro' } })));
    await A.page.click('[data-to="options"]');
    await A.page.click('#device-card [data-act="upload-device"]');
    await until(() => db.players.some((p) => p.data.name === 'Vechi'));
    check('admin sends the phone’s old data to the club', db.players.some((p) => p.data.name === 'Vechi'));
    check('the phone remembers it was sent', (await A.page.textContent('#device-card')).includes('Trimise în club'));

    // ------------------------------------------------ a longer list: search and groups
    for (const [n, l] of [['Mărioara Pop', 'marioara'], ['Dan Ilie', 'dan.ilie'], ['Elena Radu', 'elena'], ['Vlad Toma', 'vlad'], ['Ioana Matei', 'ioana']]) {
      db.invites.push({ email: `${l}@cont.royalclub.ro`, role: 'viewer', name: n });
      createUser(`${l}@cont.royalclub.ro`, 'parola-parinte');
    }
    await A.page.click('[data-to="accounts"]');
    await A.page.waitForSelector('#acc-q');
    check('with many accounts the list comes first, the form opens on demand', (await A.page.$('form[data-form="new-account"]')) === null && (await A.page.$('#open-new-account')) !== null);
    check('the account list is fresh and grouped by role', (await A.page.$$('.acc-row')).length === 8 && (await A.page.textContent('#acc-list')).includes('Vizitator (jucător sau părinte) · 6'));
    await A.page.fill('#acc-q', 'mario');
    check('searching finds a name with diacritics', (await A.page.$$eval('#acc-list .acc-row', (r) => r.map((x) => x.textContent))).join('|').includes('Mărioara') && (await A.page.$$('#acc-list .acc-row')).length === 1);
    await A.page.screenshot({ path: `${OUT}/c7-account-search.png` });
    await A.page.fill('#acc-q', '');

    // ------------------------------------------------ admin switches the coach off
    await A.page.waitForSelector('.acc-row:has-text("Ana")');
    await A.page.selectOption('.acc-row:has-text("Ana") select', 'disabled');
    await A.page.waitForTimeout(300);
    await C.page.reload();
    await C.page.waitForSelector('.login-card h1');
    check('a switched-off account is locked out', (await C.page.textContent('.login-card h1')).includes('nu este activ'));
    await C.page.screenshot({ path: `${OUT}/c5-disabled.png` });

    // ------------------------------------------------ sign out clears the device
    await V.page.click('[data-to="options"]');
    await V.page.click('[data-act="sign-out"]');
    await V.page.waitForSelector('#login-id');
    const left = await V.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('royalclub.cloud.') || k === 'royalclub.auth'));
    check('signing out removes the club data from the device', left.length === 0, left.join(','));

    // phone width check
    for (const p of [A.page, C.page]) {
      const o = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (o > 0) errs.push('horizontal overflow ' + o);
    }
  } catch (e) {
    errs.push('STOPPED: ' + e.message.split('\n')[0]);
  }
  console.log(checks.join('\n'));
  console.log('ERRORS', JSON.stringify(errs, null, 1));
  await browser.close();
  process.exitCode = checks.some((c) => c.startsWith('FAIL')) || errs.length ? 1 : 0;
})();
