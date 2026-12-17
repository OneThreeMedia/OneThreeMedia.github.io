// Demo backend: sample company data kept only in this browser.
// Used automatically when config.js has no Supabase details, so you can
// try every screen before setting anything up. Mirrors the rules in schema.sql.

const KEY = 'teamclock-demo-v1';
const SESSION_KEY = 'teamclock-demo-session';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable: keep in memory */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function businessDays(start, end) {
  let n = 0;
  for (let d = parseYmd(start); d <= parseYmd(end); d = addDays(d, 1)) if (d.getDay() % 6 !== 0) n++;
  return n;
}
const clone = (x) => JSON.parse(JSON.stringify(x));
const fail = (m) => { throw new Error(m); };
const wait = () => new Promise((r) => setTimeout(r, 120));

function rng(seed) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }

function seed() {
  const rand = rng(42);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const at = (day, h, m) => { const d = new Date(day); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const people = [
    ['u1', 'Olivia Martin', 'olivia@demo.co', 'admin', 'Owner', 'Management'],
    ['u2', 'Daniel Reyes', 'daniel@demo.co', 'employee', 'Office Manager', 'Office'],
    ['u3', 'Sam Chen', 'sam@demo.co', 'employee', 'Estimator', 'Sales'],
    ['u4', 'Priya Patel', 'priya@demo.co', 'employee', 'Accountant', 'Office'],
    ['u5', 'Marcus Johnson', 'marcus@demo.co', 'employee', 'Field Technician', 'Field'],
    ['u6', 'Emily Nguyen', 'emily@demo.co', 'employee', 'Sales Rep', 'Sales'],
    ['u7', 'Tom Kowalski', 'tom@demo.co', 'employee', 'Warehouse Lead', 'Warehouse'],
    ['u8', 'Grace Okafor', 'grace@demo.co', 'employee', 'Project Coordinator', 'Office'],
    ['u9', 'Ryan Bell', 'ryan@demo.co', 'employee', 'Field Technician', 'Field'],
  ];
  const profiles = people.map(([id, full_name, email, role, title, department], i) => ({
    id, full_name, email, role, title, department, phone: null,
    hire_date: ymd(addDays(today, -400 - i * 97)), vacation_days_per_year: i === 0 ? 20 : 10, sick_days_per_year: 5,
    active: id !== 'u9', deactivated_at: id === 'u9' ? addDays(today, -20).toISOString() : null,
    created_at: addDays(today, -60).toISOString(),
  }));
  const reqs = [];
  let rid = 1;
  const req = (user_id, type, s, e, status, reason, half_day = false) => {
    const start = ymd(addDays(today, s)), end = ymd(addDays(today, e));
    reqs.push({ id: rid++, user_id, type, start_date: start, end_date: end, half_day,
      days: half_day ? 0.5 : businessDays(start, end), reason, status,
      reviewed_by: status === 'pending' ? null : 'u1', reviewed_at: status === 'pending' ? null : addDays(today, s - 3).toISOString(),
      review_note: status === 'denied' ? 'We are short-staffed that week — can you pick other dates?' : null,
      created_by: user_id, created_at: addDays(today, Math.min(s, 0) - 5).toISOString() });
  };
  req('u6', 'sick', 0, 0, 'approved', 'Flu');
  req('u8', 'vacation', 7, 11, 'pending', 'Family trip to Kenora');
  req('u7', 'personal', 14, 14, 'pending', 'Moving day');
  req('u4', 'vacation', -30, -26, 'approved', 'Holidays');
  req('u3', 'vacation', 21, 23, 'denied', 'Long weekend');
  req('u5', 'sick', -9, -9, 'approved', null);
  req('u2', 'personal', -4, -4, 'approved', 'Appointment', true);

  const entries = [];
  let eid = 1;
  const awayOn = (uid, day) => reqs.some((r) => r.user_id === uid && r.status === 'approved' && ymd(day) >= r.start_date && ymd(day) <= r.end_date && !r.half_day);
  for (let back = 20; back >= 0; back--) {
    const day = addDays(today, -back);
    if (day.getDay() % 6 === 0) continue;
    for (const p of profiles) {
      if (p.id === 'u9' && back < 20) continue;
      if (awayOn(p.id, day)) continue;
      const field = p.department === 'Field';
      const loc = field ? 'site' : (rand() < 0.15 ? 'remote' : 'office');
      const inH = 7 + Math.floor(rand() * 2), inM = Math.floor(rand() * 60);
      const outH = 16 + Math.floor(rand() * 2), outM = Math.floor(rand() * 60);
      const isToday = back === 0;
      if (isToday && ['u3', 'u7'].includes(p.id)) continue; // not in yet today
      const e = { id: eid++, user_id: p.id, clock_in: at(day, inH, inM), clock_out: isToday ? null : at(day, outH, outM),
        work_location: loc, note: null, edited_by: null, edited_at: null, created_at: at(day, inH, inM) };
      if (isToday && new Date(e.clock_in) > now) e.clock_in = new Date(now - 30 * 60000).toISOString();
      if (back === 1 && p.id === 'u5') e.clock_out = null; // forgot to clock out yesterday
      if (isToday && p.id === 'u1') continue; // let the demo user clock in themselves
      if (isToday && p.id === 'u5') continue;
      entries.push(e);
    }
  }
  return {
    settings: { id: 1, company_name: 'Demo Family Co.', timezone: 'America/Winnipeg', show_team_board: true,
      long_shift_alert_hours: 12, default_vacation_days: 10, default_sick_days: 5, updated_at: now.toISOString() },
    profiles, entries, requests: reqs, invites: [], audit: [], nextEntry: eid, nextReq: rid, nextAudit: 1,
  };
}

export function createDemoApi() {
  let db;
  try { db = JSON.parse(store.get(KEY)); } catch { db = null; }
  if (!db || !db.profiles) db = seed();
  let currentId = store.get(SESSION_KEY);
  let authCb = () => {};

  const save = () => store.set(KEY, JSON.stringify(db));
  const me = () => db.profiles.find((p) => p.id === currentId);
  const requireActive = () => { const m = me(); if (!m || !m.active) fail('Your access has been removed. Please contact your administrator.'); return m; };
  const requireAdmin = () => { const m = requireActive(); if (m.role !== 'admin') fail('Only an administrator can do this.'); return m; };
  const isAdmin = () => { const m = me(); return !!(m && m.active && m.role === 'admin'); };
  const audit = (action, target_user, details) => {
    db.audit.push({ id: db.nextAudit++, actor: currentId, action, target_user, details, created_at: new Date().toISOString() });
  };
  const canSeeUser = (uid) => isAdmin() || (uid === currentId && me()?.active);
  const todayStr = () => ymd(new Date());

  const api = {
    mode: 'demo',
    demoUsers: () => db.profiles.filter((p) => p.active).map((p) => ({ id: p.id, name: p.full_name, role: p.role, email: p.email })),
    demoReset() { store.del(KEY); store.del(SESSION_KEY); db = seed(); currentId = null; save(); },
    async demoSwitch(id) { currentId = id; store.set(SESSION_KEY, id); authCb('SIGNED_IN', { user: { id } }); },

    async session() { return currentId && me() ? { user: { id: currentId } } : null; },
    onAuth(cb) { authCb = cb; },
    async signIn(email) {
      await wait();
      const p = db.profiles.find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
      if (!p) fail('Email or password is incorrect. (Demo: use one of the demo emails, any password.)');
      currentId = p.id; store.set(SESSION_KEY, p.id); authCb('SIGNED_IN', { user: { id: p.id } });
    },
    async signUp({ code, name, email }) {
      await wait();
      const c = code.trim().toUpperCase();
      const inv = db.invites.find((i) => i.code === c && !i.revoked && !i.used_by && new Date(i.expires_at) > new Date()
        && (!i.email || i.email.toLowerCase() === email.trim().toLowerCase()));
      if (!inv) fail("That invite code isn't valid, has expired, or was already used. Ask your administrator for a new invite link.");
      if (db.profiles.some((p) => p.email.toLowerCase() === email.trim().toLowerCase())) fail('An account with this email already exists. Try signing in instead.');
      const id = 'u' + (db.profiles.length + 1) + '_' + Date.now().toString(36);
      db.profiles.push({ id, email: email.trim(), full_name: name.trim() || inv.full_name || email.split('@')[0], role: inv.role,
        title: null, department: null, phone: null, hire_date: todayStr(),
        vacation_days_per_year: db.settings.default_vacation_days, sick_days_per_year: db.settings.default_sick_days,
        active: true, deactivated_at: null, created_at: new Date().toISOString() });
      inv.used_by = id; inv.used_at = new Date().toISOString();
      currentId = id; audit('joined_with_invite', id, { code: c });
      save(); store.set(SESSION_KEY, id); authCb('SIGNED_IN', { user: { id } });
      return { needsConfirm: false };
    },
    async signOut() { currentId = null; store.del(SESSION_KEY); authCb('SIGNED_OUT', null); },
    async resetPassword() { await wait(); },
    async updatePassword() { await wait(); },

    async me() { return clone(me() || null); },
    async settings() { requireActive(); return clone(db.settings); },

    async openEntry(userId) {
      if (!canSeeUser(userId)) return null;
      return clone(db.entries.find((e) => e.user_id === userId && !e.clock_out) || null);
    },
    async entries({ userId, from, to } = {}) {
      return clone(db.entries.filter((e) => canSeeUser(e.user_id)
        && (!userId || e.user_id === userId)
        && (!from || new Date(e.clock_in) >= from) && (!to || new Date(e.clock_in) < to))
        .sort((a, b) => b.clock_in.localeCompare(a.clock_in)));
    },
    async openEntries() { return clone(db.entries.filter((e) => !e.clock_out && canSeeUser(e.user_id))); },
    async clockIn(location, note) {
      await wait(); requireActive();
      if (!['office', 'remote', 'site'].includes(location)) fail('Unknown work location.');
      if (db.entries.some((e) => e.user_id === currentId && !e.clock_out)) fail('You are already clocked in.');
      const e = { id: db.nextEntry++, user_id: currentId, clock_in: new Date().toISOString(), clock_out: null,
        work_location: location, note: note?.trim() || null, edited_by: null, edited_at: null, created_at: new Date().toISOString() };
      db.entries.push(e); save(); return clone(e);
    },
    async clockOut(note) {
      await wait(); requireActive();
      const e = db.entries.find((x) => x.user_id === currentId && !x.clock_out);
      if (!e) fail('You are not clocked in.');
      e.clock_out = new Date().toISOString();
      if (note?.trim()) e.note = [e.note, note.trim()].filter(Boolean).join(' · ');
      save(); return clone(e);
    },

    async requests({ userId, status, overlapsFrom, overlapsTo } = {}) {
      const st = status ? [].concat(status) : null;
      return clone(db.requests.filter((r) => canSeeUser(r.user_id)
        && (!userId || r.user_id === userId) && (!st || st.includes(r.status))
        && (!overlapsFrom || r.end_date >= overlapsFrom) && (!overlapsTo || r.start_date <= overlapsTo))
        .sort((a, b) => b.start_date.localeCompare(a.start_date)));
    },
    async requestTimeOff({ type, start, end, halfDay, reason }) {
      await wait(); requireActive();
      if (!start || !end) fail('Please choose the dates.');
      if (end < start) fail('The end date is before the start date.');
      if (halfDay && start !== end) fail('A half day must start and end on the same date.');
      let days = businessDays(start, end);
      if (!days) fail('Those dates are only weekend days.');
      if (halfDay) days = 0.5;
      if (db.requests.some((r) => r.user_id === currentId && ['pending', 'approved'].includes(r.status) && r.start_date <= end && r.end_date >= start)) {
        fail('You already have a request that overlaps these dates.');
      }
      const r = { id: db.nextReq++, user_id: currentId, type, start_date: start, end_date: end, half_day: !!halfDay, days,
        reason: reason?.trim() || null, status: 'pending', reviewed_by: null, reviewed_at: null, review_note: null,
        created_by: currentId, created_at: new Date().toISOString() };
      db.requests.push(r); save(); return clone(r);
    },
    async cancelRequest(id) {
      await wait(); requireActive();
      const r = db.requests.find((x) => x.id === id && x.user_id === currentId);
      if (!r || !(r.status === 'pending' || (r.status === 'approved' && r.start_date > todayStr()))) {
        fail('This request can no longer be cancelled. Please contact your administrator.');
      }
      r.status = 'cancelled'; save(); return clone(r);
    },
    async teamStatus() {
      requireActive();
      const admin = isAdmin();
      if (!admin && !db.settings.show_team_board) fail('The team board is turned off.');
      const t = todayStr();
      return db.profiles.filter((p) => p.active).sort((a, b) => a.full_name.localeCompare(b.full_name)).map((p) => {
        const e = db.entries.find((x) => x.user_id === p.id && !x.clock_out);
        const away = db.requests.find((r) => r.user_id === p.id && r.status === 'approved' && t >= r.start_date && t <= r.end_date);
        return { user_id: p.id, full_name: p.full_name, title: p.title, department: p.department,
          status: e ? e.work_location : away ? 'away' : 'out', since: e?.clock_in || null,
          away_type: admin && away ? away.type : null, away_until: away?.end_date || null };
      });
    },

    async employees() { requireAdmin(); return clone([...db.profiles].sort((a, b) => a.full_name.localeCompare(b.full_name))); },
    async updateEmployee(p) {
      await wait(); requireAdmin();
      const e = db.profiles.find((x) => x.id === p.id) || fail('Employee not found.');
      if (e.role === 'admin' && p.role !== 'admin' && db.profiles.filter((x) => x.role === 'admin' && x.active).length <= 1) {
        fail('You cannot remove the last administrator.');
      }
      const before = clone(e);
      Object.assign(e, { full_name: p.full_name?.trim() || e.full_name, title: p.title?.trim() || null, department: p.department?.trim() || null,
        phone: p.phone?.trim() || null, role: p.role, hire_date: p.hire_date || null,
        vacation_days_per_year: Number(p.vacation_days_per_year), sick_days_per_year: Number(p.sick_days_per_year) });
      audit('employee_updated', e.id, { before, after: clone(e) }); save(); return clone(e);
    },
    async setActive(id, active, reason) {
      await wait(); requireAdmin();
      if (id === currentId && !active) fail('You cannot deactivate your own account.');
      const e = db.profiles.find((x) => x.id === id) || fail('Employee not found.');
      e.active = active; e.deactivated_at = active ? null : new Date().toISOString();
      if (!active) {
        db.entries.filter((x) => x.user_id === id && !x.clock_out).forEach((x) => {
          x.clock_out = new Date().toISOString(); x.edited_by = currentId; x.edited_at = x.clock_out;
          x.note = [x.note, 'Closed automatically when access was removed'].filter(Boolean).join(' · ');
        });
        db.requests.filter((r) => r.user_id === id && r.status === 'pending').forEach((r) => { r.status = 'cancelled'; });
      }
      audit(active ? 'access_restored' : 'access_removed', id, { reason }); save(); return clone(e);
    },
    async createInvite({ role, email, name, days }) {
      await wait(); requireAdmin();
      const part = () => Math.random().toString(16).slice(2, 6).toUpperCase().padEnd(4, '0');
      const inv = { code: `${part()}-${part()}-${part()}`, role, email: email?.trim().toLowerCase() || null, full_name: name?.trim() || null,
        created_by: currentId, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + days * 864e5).toISOString(),
        used_by: null, used_at: null, revoked: false };
      db.invites.push(inv); audit('invite_created', null, { code: inv.code, role, email }); save(); return clone(inv);
    },
    async invites() {
      requireAdmin();
      return clone(db.invites.filter((i) => !i.used_by && !i.revoked && new Date(i.expires_at) > new Date()).reverse());
    },
    async revokeInvite(code) {
      await wait(); requireAdmin();
      const i = db.invites.find((x) => x.code === code); if (i && !i.used_by) i.revoked = true;
      audit('invite_revoked', null, { code }); save();
    },
    async saveEntry(e, reason) {
      await wait(); requireAdmin();
      if (!reason?.trim()) fail('Please give a reason for the change.');
      if (e.clock_out && new Date(e.clock_out) <= new Date(e.clock_in)) fail('Clock-out must be after clock-in.');
      if (new Date(e.clock_in) > new Date(Date.now() + 5 * 60000)) fail('Clock-in cannot be in the future.');
      if (!e.clock_out && db.entries.some((x) => x.user_id === e.user_id && !x.clock_out && x.id !== e.id)) {
        fail('This person already has an open shift. Add a clock-out time.');
      }
      const stamp = { edited_by: currentId, edited_at: new Date().toISOString() };
      if (!e.id) {
        const n = { id: db.nextEntry++, user_id: e.user_id, clock_in: e.clock_in, clock_out: e.clock_out || null,
          work_location: e.work_location, note: e.note?.trim() || null, created_at: new Date().toISOString(), ...stamp };
        db.entries.push(n); audit('entry_added', e.user_id, { entry: n, reason }); save(); return clone(n);
      }
      const x = db.entries.find((y) => y.id === e.id) || fail('Entry not found.');
      const before = clone(x);
      Object.assign(x, { clock_in: e.clock_in, clock_out: e.clock_out || null, work_location: e.work_location, note: e.note?.trim() || null, ...stamp });
      audit('entry_edited', x.user_id, { before, after: clone(x), reason }); save(); return clone(x);
    },
    async deleteEntry(id, reason) {
      await wait(); requireAdmin();
      if (!reason?.trim()) fail('Please give a reason for the change.');
      const i = db.entries.findIndex((x) => x.id === id); if (i < 0) fail('Entry not found.');
      const [old] = db.entries.splice(i, 1); audit('entry_deleted', old.user_id, { entry: old, reason }); save();
    },
    async reviewRequest(id, status, note) {
      await wait(); requireAdmin();
      const r = db.requests.find((x) => x.id === id) || fail('Request not found.');
      Object.assign(r, { status, reviewed_by: currentId, reviewed_at: new Date().toISOString(), review_note: note?.trim() || null });
      audit('time_off_' + status, r.user_id, { request_id: id, type: r.type, start: r.start_date, end: r.end_date, note }); save(); return clone(r);
    },
    async recordAbsence({ userId, type, start, end, halfDay, note }) {
      await wait(); requireAdmin();
      if (!start || !end) fail('Please choose the dates.');
      if (end < start) fail('The end date is before the start date.');
      if (halfDay && start !== end) fail('A half day must start and end on the same date.');
      const days = halfDay ? 0.5 : businessDays(start, end);
      if (!days) fail('Those dates are only weekend days.');
      const r = { id: db.nextReq++, user_id: userId, type, start_date: start, end_date: end, half_day: !!halfDay, days,
        reason: note?.trim() || null, status: 'approved', reviewed_by: currentId, reviewed_at: new Date().toISOString(),
        review_note: null, created_by: currentId, created_at: new Date().toISOString() };
      db.requests.push(r); audit('absence_recorded', userId, r); save(); return clone(r);
    },
    async updateSettings(s) {
      await wait(); requireAdmin();
      Object.assign(db.settings, { company_name: s.company_name?.trim() || db.settings.company_name, timezone: s.timezone,
        show_team_board: !!s.show_team_board, long_shift_alert_hours: Number(s.long_shift_alert_hours),
        default_vacation_days: Number(s.default_vacation_days), default_sick_days: Number(s.default_sick_days), updated_at: new Date().toISOString() });
      audit('settings_updated', null, clone(db.settings)); save(); return clone(db.settings);
    },
    async audit() { requireAdmin(); return clone([...db.audit].reverse().slice(0, 300)); },
  };
  save();
  return api;
}
