// Qlockedin — clock in/out, time off and team status for a small company.
// Plain JavaScript, no build step. Screens are rendered as HTML strings;
// clicks are handled through data-act="..." and forms through data-form="...".

import { createDemoApi } from './api-demo.js';

const CFG = window.QLOCKEDIN_CONFIG || {};
const S = {
  api: null, me: null, settings: null, authView: 'login', invite: null, setupOwner: false,
  modal: null, installPrompt: null, timer: null, renderId: 0, employees: null, entryCache: {},
  report: { preset: 'this-week', from: null, to: null, userId: '' },
};

// ------------------------------------------------------------------ helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const weekStart = (d = new Date()) => { const x = startOfDay(d); return addDays(x, -((x.getDay() + 6) % 7)); };
const todayStr = () => ymd(new Date());
const hoursOf = (e) => ((e.clock_out ? new Date(e.clock_out) : new Date()) - new Date(e.clock_in)) / 36e5;
const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDay = (d) => (typeof d === 'string' ? parseYmd(d) : d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const fmtShort = (d) => (typeof d === 'string' ? parseYmd(d) : d).toLocaleDateString([], { month: 'short', day: 'numeric' });
const fmtDateTime = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtDur = (h) => { const m = Math.max(0, Math.round(h * 60)); return `${Math.floor(m / 60)}h ${pad(m % 60)}m`; };
const hhmm = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtNum = (n) => (Math.round(n * 100) / 100).toString();
const initials = (name) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
const isAdmin = () => S.me?.role === 'admin' && S.me?.active;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } } };

function businessDaysBetween(start, end) {
  let n = 0;
  for (let d = parseYmd(start); d <= parseYmd(end); d = addDays(d, 1)) if (d.getDay() % 6 !== 0) n++;
  return n;
}
// Days of a time-off request that fall inside [from, to] (YYYY-MM-DD strings).
function overlapDays(r, from, to) {
  const s = r.start_date > from ? r.start_date : from;
  const e = r.end_date < to ? r.end_date : to;
  if (s > e) return 0;
  if (r.half_day) return 0.5;
  return businessDaysBetween(s, e);
}

const STATUS = {
  office: { label: 'In office', cls: 'c-office', color: 'var(--office)' },
  remote: { label: 'Remote', cls: 'c-remote', color: 'var(--remote)' },
  site: { label: 'On site', cls: 'c-site', color: 'var(--site)' },
  away: { label: 'Away', cls: 'c-away', color: 'var(--away)' },
  out: { label: 'Not clocked in', cls: 'c-out', color: 'var(--out)' },
};
const LOCATIONS = { office: 'Office', remote: 'Remote', site: 'On site' };
const TYPES = { vacation: 'Vacation', sick: 'Sick', personal: 'Personal', unpaid: 'Unpaid', other: 'Other' };
const chip = (cls, text, dot) => `<span class="chip ${cls}">${dot ? `<i style="background:${dot}"></i>` : ''}${esc(text)}</span>`;
const statusChip = (s) => chip(STATUS[s].cls, STATUS[s].label, STATUS[s].color);
const reqChip = (s) => chip('c-' + s, s[0].toUpperCase() + s.slice(1));
const dateRange = (r) => r.start_date === r.end_date ? fmtDay(r.start_date) + (r.half_day ? ' (half day)' : '') : `${fmtShort(r.start_date)} – ${fmtShort(r.end_date)}`;
const avatar = (name, status) => `<div class="initials">${esc(initials(name))}${status ? `<span class="st" style="background:${STATUS[status].color}"></span>` : ''}</div>`;

const ICON = {
  logo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  hours: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  team: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17 14.5c2.3.2 4 1.8 4.5 4.5"/></svg>',
  inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13l2.5-8h11L20 13v6H4z"/><path d="M4 13h5l1 2h4l1-2h5"/></svg>',
  people: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M7.5 17c.8-2 2.5-3 4.5-3s3.7 1 4.5 3"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
};

// ------------------------------------------------------------------ UI primitives
function toast(msg, isError) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast' + (isError ? ' error' : '');
  t.textContent = msg;
  t.setAttribute('role', 'status');
  document.body.appendChild(t);
  setTimeout(() => t.remove(), isError ? 5000 : 2600);
}
const showError = (e) => toast(e?.message || String(e), true);

function openModal(html, ctx = {}) {
  closeModal();
  S.modal = ctx;
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  back.addEventListener('mousedown', (e) => { if (e.target === back) closeModal(); });
  document.body.appendChild(back);
  back.querySelector('input:not([type=hidden]):not([readonly]), select, textarea')?.focus({ preventScroll: true });
}
function confirmBox(msg, okLabel = 'OK', danger = false) {
  return new Promise((resolve) => {
    openModal(`<h2 style="font-size:1.1rem">${esc(msg)}</h2><div class="actions"><button class="btn" data-act="confirm-no">Cancel</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-act="confirm-yes">${esc(okLabel)}</button></div>`, { resolve });
  });
}
function closeModal() { document.querySelector('.modal-back')?.remove(); S.modal = null; }

async function busy(btn, fn) {
  const old = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = 'Working…'; }
  try { return await fn(); } catch (e) { showError(e); return undefined; } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } }
}

function download(filename, rows) {
  const csv = rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('Copied'); } catch { toast('Copy failed — press and hold to copy', true); }
    ta.remove();
  }
}

// ------------------------------------------------------------------ routing
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  if (!h || /access_token|error_description|type=recovery/.test(h)) return ['home'];
  return h.split('/').map(decodeURIComponent);
}
const go = (path) => { if (location.hash === '#/' + path) render(); else location.hash = '/' + path; };

function tabs() {
  if (isAdmin()) {
    return [['home', 'Home', ICON.home], ['team', 'Team', ICON.team], ['requests', 'Requests', ICON.inbox],
      ['people', 'People', ICON.people], ['reports', 'Reports', ICON.chart]];
  }
  const t = [['home', 'Clock', ICON.home], ['hours', 'My hours', ICON.hours], ['timeoff', 'Time off', ICON.cal]];
  if (S.settings?.show_team_board) t.push(['team', 'Team', ICON.team]);
  return t;
}

const SCREENS = {};

async function render() {
  const id = ++S.renderId;
  clearInterval(S.timer);
  const app = document.getElementById('app');
  if (!S.me) { app.innerHTML = demoBar() + authScreen(); return; }
  if (!S.me.active) { app.innerHTML = demoBar() + deactivatedScreen(); return; }

  const [name, ...args] = route();
  const allowed = SCREENS[name] && (!SCREENS[name].admin || isAdmin())
    && !(name === 'team' && !isAdmin() && !S.settings?.show_team_board);
  const screen = allowed ? SCREENS[name] : SCREENS.home;
  const pending = isAdmin() ? S.pendingCount : 0;
  app.innerHTML = `${demoBar()}
    <header class="topbar">
      <div class="company">${esc(S.settings?.company_name || CFG.APP_NAME || 'Qlockedin')}</div>
      <button class="avatar-btn" data-act="menu" aria-label="Account menu">${esc(initials(S.me.full_name))}</button>
    </header>
    <main id="main"><div class="spinner"></div></main>
    <nav class="tabbar"><div class="tabbar-inner">${tabs().map(([key, label, icon]) => `
      <a class="tab ${key === name || (key === 'home' && screen === SCREENS.home) ? 'active' : ''}" href="#/${key}">${icon}<span>${label}</span>
      ${key === 'requests' && pending ? `<span class="dot">${pending}</span>` : ''}</a>`).join('')}</div></nav>`;
  try {
    const html = await screen.render(...args);
    if (id !== S.renderId) return;
    document.getElementById('main').innerHTML = html;
    screen.after?.(...args);
    startTicker();
  } catch (e) {
    if (id !== S.renderId) return;
    document.getElementById('main').innerHTML = `<div class="card"><div class="banner danger">${esc(e.message || e)}</div>
      <button class="btn block" style="margin-top:12px" data-act="reload">Try again</button></div>`;
  }
  refreshPendingCount();
}

// Keeps "clocked in for 3h 12m" counters live.
function startTicker() {
  const tick = () => {
    document.querySelectorAll('[data-since]').forEach((el) => { el.textContent = fmtDur((Date.now() - new Date(el.dataset.since)) / 36e5); });
    document.querySelectorAll('[data-now]').forEach((el) => { el.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); });
  };
  tick();
  S.timer = setInterval(tick, 15000);
}

async function refreshPendingCount() {
  if (!isAdmin()) return;
  try {
    const n = (await S.api.requests({ status: 'pending' })).length;
    if (n !== S.pendingCount) {
      S.pendingCount = n;
      const tab = document.querySelector('.tab[href="#/requests"]');
      if (tab) { tab.querySelector('.dot')?.remove(); if (n) tab.insertAdjacentHTML('beforeend', `<span class="dot">${n}</span>`); }
    }
  } catch { /* non-critical */ }
}

async function getEmployees(force) {
  if (!S.employees || force) S.employees = await S.api.employees();
  return S.employees;
}
const empMap = async () => Object.fromEntries((await getEmployees()).map((e) => [e.id, e]));

// ------------------------------------------------------------------ demo bar
function demoBar() {
  if (S.api?.mode !== 'demo') return '';
  const users = S.api.demoUsers();
  return `<div class="demo-bar"><strong>DEMO</strong> sample data on this device only · Viewing as
    <select data-change="demo-switch" aria-label="Switch demo user">${users.map((u) =>
      `<option value="${u.id}" ${S.me?.id === u.id ? 'selected' : ''}>${esc(u.name)}${u.role === 'admin' ? ' (admin)' : ''}</option>`).join('')}
      ${S.me ? '' : '<option selected disabled>— signed out —</option>'}</select>
    <button data-act="demo-reset">Reset demo</button></div>`;
}

// ------------------------------------------------------------------ auth screens
function authScreen() {
  const v = S.authView;
  const head = (title, sub) => `<div class="logo">${ICON.logo}</div><h1>${title}</h1><p class="muted" style="margin:6px 0 20px">${sub}</p>`;
  let body;
  if (v === 'join') {
    body = `${head(S.setupOwner ? 'Create the owner account' : 'Join your team', S.setupOwner
      ? 'This first account becomes the administrator. Only do this once, right after setup.'
      : 'Enter the invite code from your administrator and create your login.')}
      <form data-form="join">
        ${S.setupOwner ? '' : `<label class="field"><span>Invite code</span><input name="code" required autocomplete="off" autocapitalize="characters" value="${esc(S.invite || '')}" placeholder="ABCD-1234-EF56"></label>`}
        <label class="field"><span>Your full name</span><input name="name" type="text" required autocomplete="name"></label>
        <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email"></label>
        <label class="field"><span>Choose a password</span><input name="password" type="password" required minlength="8" autocomplete="new-password"><small>At least 8 characters.</small></label>
        <button class="btn primary block" type="submit">${S.setupOwner ? 'Create owner account' : 'Create my account'}</button>
      </form>
      <p class="small center" style="margin-top:18px">Already have an account? <a href="#" data-act="auth" data-view="login">Sign in</a></p>`;
  } else if (v === 'forgot') {
    body = `${head('Reset password', "We'll email you a link to choose a new password.")}
      <form data-form="forgot">
        <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email"></label>
        <button class="btn primary block" type="submit">Send reset link</button>
      </form>
      <p class="small" style="margin-top:18px"><a href="#" data-act="auth" data-view="login">Back to sign in</a></p>`;
  } else if (v === 'newpw') {
    body = `${head('Choose a new password', 'Enter a new password for your account.')}
      <form data-form="newpw">
        <label class="field"><span>New password</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
        <button class="btn primary block" type="submit">Save password</button>
      </form>`;
  } else if (v === 'check-email') {
    body = `${head('Check your email', 'We sent you a link to confirm your email address. Open it on this phone, then come back here and sign in.')}
      <button class="btn block" data-act="auth" data-view="login">Back to sign in</button>`;
  } else {
    body = `${head(esc(CFG.APP_NAME || 'Qlockedin'), 'Sign in to clock in, see your hours and request time off.')}
      ${S.api.mode === 'demo' ? `<div class="banner info" style="margin-bottom:16px"><div>Demo: tap a person to sign in as them.<div class="row wrap" style="margin-top:8px">
        ${S.api.demoUsers().slice(0, 4).map((u) => `<button class="btn sm" data-act="demo-login" data-id="${u.id}">${esc(u.name.split(' ')[0])}${u.role === 'admin' ? ' (admin)' : ''}</button>`).join('')}</div></div></div>` : ''}
      <form data-form="login">
        <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="username"></label>
        <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="current-password"></label>
        <button class="btn primary block" type="submit">Sign in</button>
      </form>
      <div class="row" style="justify-content:space-between;margin-top:18px" >
        <a href="#" class="small" data-act="auth" data-view="forgot">Forgot password?</a>
        <a href="#" class="small" data-act="auth" data-view="join">I have an invite code</a>
      </div>`;
  }
  return `<div class="auth"><div class="card">${body}</div></div>`;
}

function deactivatedScreen() {
  return `<div class="auth"><div class="card"><div class="logo" style="background:var(--danger)">${ICON.logo}</div>
    <h1>Access removed</h1><p class="muted" style="margin:8px 0 20px">Your account for ${esc(S.settings?.company_name || 'this company')} is no longer active.
    If you think this is a mistake, please contact your administrator.</p>
    <button class="btn block" data-act="signout">Sign out</button></div></div>`;
}

// ------------------------------------------------------------------ HOME
SCREENS.home = {
  async render() {
    const now = new Date();
    const ws = weekStart(now);
    const [open, week, mine] = await Promise.all([
      S.api.openEntry(S.me.id),
      S.api.entries({ userId: S.me.id, from: ws, to: addDays(ws, 7) }),
      S.api.requests({ userId: S.me.id, status: ['pending', 'approved'], overlapsFrom: todayStr() }),
    ]);
    // include a shift still open from before this week
    const weekAll = open && !week.some((e) => e.id === open.id) ? [open, ...week] : week;
    const todayEntries = weekAll.filter((e) => new Date(e.clock_in) >= startOfDay(now));
    const offToday = mine.find((r) => r.status === 'approved' && r.start_date <= todayStr() && r.end_date >= todayStr());
    const alertH = Number(S.settings?.long_shift_alert_hours || 12);
    const longOpen = open && hoursOf(open) > alertH;

    const clock = open ? `
      <div class="card clock-card">
        <div class="clock-state" style="color:var(--office)">● Clocked in · ${esc(LOCATIONS[open.work_location])}</div>
        <div class="clock-time" data-since="${open.clock_in}">${fmtDur(hoursOf(open))}</div>
        <div class="muted">since ${fmtTime(open.clock_in)}${new Date(open.clock_in) < startOfDay(now) ? ` on ${fmtDay(new Date(open.clock_in))}` : ''}</div>
        ${open.note ? `<div class="small muted" style="margin-top:6px">“${esc(open.note)}”</div>` : ''}
        <button class="big-btn out" data-act="clock-out">Clock out</button>
      </div>` : `
      <div class="card clock-card">
        <div class="clock-state muted">${offToday ? `Booked off today · ${esc(TYPES[offToday.type])}` : "You're clocked out"}</div>
        <div class="clock-time" data-now>${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
        <div class="muted">${fmtDay(now)}</div>
        <form data-form="clock-in">
          <div class="seg" role="radiogroup" aria-label="Where are you working?">
            ${Object.entries(LOCATIONS).map(([k, v], i) => `<label><input type="radio" name="location" value="${k}" ${i === 0 ? 'checked' : ''}><span>${v}</span></label>`).join('')}
          </div>
          <details style="margin-top:12px;text-align:left"><summary class="small muted" style="cursor:pointer">Add a note (optional)</summary>
            <input name="note" type="text" maxlength="200" placeholder="e.g. Working at the Smith job site" style="margin-top:8px"></details>
          <button class="big-btn in" type="submit">Clock in</button>
        </form>
      </div>`;

    const stats = `<div class="grid2">
      <div class="card stat"><div class="l">Today</div><div class="n">${fmtDur(sum(todayEntries, hoursOf))}</div></div>
      <a class="card stat" href="#/hours"><div class="l">This week</div><div class="n">${fmtDur(sum(weekAll, hoursOf))}</div></a></div>`;

    const upcoming = mine.filter((r) => r.end_date >= todayStr()).sort((a, b) => a.start_date.localeCompare(b.start_date)).slice(0, 3);
    const timeoff = `<div class="card"><div class="card-title"><h2>Upcoming time off</h2><a class="btn sm" href="#/timeoff">Request</a></div>
      ${upcoming.length ? `<ul class="list">${upcoming.map((r) => `<li><div class="grow"><div class="title">${esc(TYPES[r.type])} · ${dateRange(r)}</div>
        <div class="small muted">${fmtNum(r.days)} day${r.days === 1 ? '' : 's'}</div></div>${reqChip(r.status)}</li>`).join('')}</ul>`
        : '<div class="small muted">Nothing booked.</div>'}</div>`;

    let admin = '';
    if (isAdmin()) admin = await adminOverview();

    const install = !isStandalone() && !ls.get('tc-install-dismissed') ? `<div class="banner info"><div style="flex:1">
      <strong>Add Qlockedin to your home screen</strong> so it opens like a normal app.</div>
      <a class="btn sm" href="#/account">How</a><button class="icon-btn" data-act="dismiss-install" aria-label="Dismiss">✕</button></div>` : '';

    return `<div class="stack">
      ${install}
      ${longOpen ? `<div class="banner warn"><div>You've been clocked in for over ${alertH} hours. Did you forget to clock out?
        If so, clock out now and ask an admin to correct the time.</div></div>` : ''}
      ${clock}${stats}${admin}${timeoff}</div>`;
  },
};

async function adminOverview() {
  const [team, pending, openEntries, emps] = await Promise.all([
    S.api.teamStatus(), S.api.requests({ status: 'pending' }), S.api.openEntries(), empMap(),
  ]);
  S.pendingCount = pending.length;
  const count = (f) => team.filter(f).length;
  const working = count((t) => ['office', 'remote', 'site'].includes(t.status));
  const alertH = Number(S.settings?.long_shift_alert_hours || 12);
  const long = openEntries.filter((e) => hoursOf(e) > alertH && emps[e.user_id]?.active);
  long.forEach((e) => { S.entryCache[e.id] = e; });
  const inNow = team.filter((t) => ['office', 'remote', 'site'].includes(t.status)).slice(0, 6);
  return `
    <div class="page-head" style="margin-bottom:0"><h2>Company today</h2></div>
    <div class="grid3">
      <a class="card stat" href="#/team"><div class="l">Working now</div><div class="n" style="color:var(--office)">${working}</div></a>
      <a class="card stat" href="#/team"><div class="l">Away today</div><div class="n" style="color:var(--away)">${count((t) => t.status === 'away')}</div></a>
      <a class="card stat" href="#/requests"><div class="l">To approve</div><div class="n" style="color:${pending.length ? 'var(--warn)' : 'inherit'}">${pending.length}</div></a>
    </div>
    ${long.length ? `<div class="card"><div class="card-title"><h3>Possibly forgot to clock out</h3></div><ul class="list">
      ${long.map((e) => `<li>${avatar(emps[e.user_id]?.full_name)}<div class="grow"><div class="title">${esc(emps[e.user_id]?.full_name)}</div>
        <div class="small muted">Clocked in ${fmtDateTime(e.clock_in)} · ${fmtDur(hoursOf(e))}</div></div>
        <button class="btn sm" data-act="edit-entry" data-id="${e.id}">Fix</button></li>`).join('')}</ul></div>` : ''}
    <div class="card"><div class="card-title"><h3>Working now</h3><a class="small" href="#/team">See all</a></div>
      ${inNow.length ? `<ul class="list">${inNow.map((t) => `<li>${avatar(t.full_name, t.status)}<div class="grow"><div class="title">${esc(t.full_name)}</div>
        <div class="small muted">${STATUS[t.status].label} since ${fmtTime(t.since)}</div></div></li>`).join('')}</ul>` : '<div class="small muted">Nobody is clocked in yet.</div>'}
    </div>`;
}

// ------------------------------------------------------------------ MY HOURS
SCREENS.hours = {
  async render(offset = '0') {
    const off = Number(offset) || 0;
    const ws = addDays(weekStart(), off * 7);
    const we = addDays(ws, 7);
    const entries = await S.api.entries({ userId: S.me.id, from: ws, to: we });
    return `<div class="page-head"><h1>My hours</h1></div>${weekView(entries, ws, off, '#/hours/')}
      <p class="small muted" style="margin:14px 4px">Times are recorded by the company server when you tap Clock in / Clock out.
      If a time is wrong, ask an administrator to correct it.</p>`;
  },
};

function weekView(entries, ws, off, base) {
  const we = addDays(ws, 6);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(ws, i);
    const list = entries.filter((e) => ymd(new Date(e.clock_in)) === ymd(d)).sort((a, b) => a.clock_in.localeCompare(b.clock_in));
    if (list.length) days.push([d, list]);
  }
  const total = sum(entries, hoursOf);
  return `<div class="card">
    <div class="row" style="margin-bottom:12px">
      <a class="btn sm" href="${base}${off - 1}" aria-label="Previous week">‹</a>
      <div class="spacer" style="text-align:center"><strong>${fmtShort(ws)} – ${fmtShort(we)}</strong>
        <div class="small muted">${off === 0 ? 'This week' : off === -1 ? 'Last week' : ''}</div></div>
      <a class="btn sm" href="${base}${off + 1}" aria-label="Next week" ${off >= 0 ? 'style="visibility:hidden"' : ''}>›</a>
    </div>
    ${days.length ? days.map(([d, list]) => `
      <div class="day-head"><span>${fmtDay(d)}</span><span>${fmtDur(sum(list, hoursOf))}</span></div>
      ${list.map((e) => `<div class="entry-line"><span>${fmtTime(e.clock_in)} – ${e.clock_out ? fmtTime(e.clock_out) : '<em>now</em>'}
        ${chip(STATUS[e.work_location].cls, LOCATIONS[e.work_location])}${e.edited_at ? ' <span class="tiny muted" title="Corrected by an administrator">· edited</span>' : ''}</span>
        <span class="muted small">${fmtDur(hoursOf(e))}</span></div>
        ${e.note ? `<div class="tiny muted" style="margin:-2px 0 4px">${esc(e.note)}</div>` : ''}`).join('')}`).join('')
      : '<div class="empty">No hours recorded this week.</div>'}
    <div class="day-head" style="margin-top:6px"><span>Week total</span><span>${fmtDur(total)}</span></div>
  </div>`;
}

// ------------------------------------------------------------------ MY TIME OFF
SCREENS.timeoff = {
  async render() {
    const reqs = await S.api.requests({ userId: S.me.id });
    const y = new Date().getFullYear();
    const bal = balances(S.me, reqs, y);
    const t = todayStr();
    const current = reqs.filter((r) => r.status === 'pending' || (r.status === 'approved' && r.end_date >= t)).sort((a, b) => a.start_date.localeCompare(b.start_date));
    const past = reqs.filter((r) => !current.includes(r)).slice(0, 30);
    const item = (r) => {
      const canCancel = r.status === 'pending' || (r.status === 'approved' && r.start_date > t);
      return `<li><div class="grow"><div class="title">${esc(TYPES[r.type])} · ${dateRange(r)}</div>
        <div class="small muted">${fmtNum(r.days)} work day${r.days === 1 ? '' : 's'}${r.reason ? ' · ' + esc(r.reason) : ''}</div>
        ${r.review_note ? `<div class="small" style="margin-top:4px">Admin: “${esc(r.review_note)}”</div>` : ''}</div>
        <div class="right">${reqChip(r.status)}${canCancel ? `<div><button class="btn sm ghost-danger" style="margin-top:6px" data-act="cancel-request" data-id="${r.id}">Cancel</button></div>` : ''}</div></li>`;
    };
    return `<div class="page-head"><h1>Time off</h1><button class="btn primary" data-act="new-request">Request time off</button></div>
      <div class="stack">${balanceCards(bal, y)}
      <div class="card"><div class="card-title"><h2>Pending &amp; upcoming</h2></div>
        ${current.length ? `<ul class="list">${current.map(item).join('')}</ul>` : '<div class="small muted">Nothing pending or upcoming.</div>'}</div>
      ${past.length ? `<div class="card"><div class="card-title"><h2>History</h2></div><ul class="list">${past.map(item).join('')}</ul></div>` : ''}
      </div>`;
  },
};

function balances(p, reqs, year) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const used = (types, status = 'approved') => sum(reqs.filter((r) => r.user_id === p.id && r.status === status && types.includes(r.type)), (r) => overlapDays(r, from, to));
  return {
    vacation: { used: used(['vacation']), pending: used(['vacation'], 'pending'), allowed: Number(p.vacation_days_per_year) },
    sick: { used: used(['sick']), pending: used(['sick'], 'pending'), allowed: Number(p.sick_days_per_year) },
    other: { used: used(['personal', 'unpaid', 'other']), pending: used(['personal', 'unpaid', 'other'], 'pending') },
  };
}
function balanceCards(b, y) {
  const card = (label, x, color) => {
    const left = x.allowed - x.used;
    return `<div class="card stat"><div class="l">${label} ${y}</div>
      <div class="n">${x.allowed != null ? fmtNum(left) : fmtNum(x.used)}<span class="small muted" style="font-weight:600"> ${x.allowed != null ? 'left' : 'used'}</span></div>
      ${x.allowed != null ? `<div class="bar"><div style="width:${Math.min(100, (x.used / (x.allowed || 1)) * 100)}%;background:${color}"></div></div>
      <div class="tiny muted" style="margin-top:6px">${fmtNum(x.used)} of ${fmtNum(x.allowed)} used${x.pending ? ` · ${fmtNum(x.pending)} pending` : ''}</div>`
      : `<div class="tiny muted" style="margin-top:6px">Personal, unpaid &amp; other${x.pending ? ` · ${fmtNum(x.pending)} pending` : ''}</div>`}</div>`;
  };
  return `<div class="grid3">${card('Vacation', b.vacation, 'var(--brand)')}${card('Sick', b.sick, 'var(--away)')}${card('Other', b.other)}</div>`;
}

function requestForm(formName, { employees, title, submit, admin } = {}) {
  const t = todayStr();
  return `<h2>${title}</h2><form data-form="${formName}">
    ${employees ? `<label class="field"><span>Employee</span><select name="userId" required>${employees.map((e) => `<option value="${e.id}">${esc(e.full_name)}</option>`).join('')}</select></label>` : ''}
    <label class="field"><span>Type</span><select name="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${admin && k === 'sick' ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <div class="grid2"><label class="field"><span>First day</span><input type="date" name="start" required value="${t}"></label>
    <label class="field"><span>Last day</span><input type="date" name="end" required value="${t}"></label></div>
    <label class="check"><input type="checkbox" name="halfDay"> Half day (single date only)</label>
    <label class="field"><span>${admin ? 'Note' : 'Reason'} <span class="muted">(optional)</span></span><textarea name="reason" maxlength="500"></textarea></label>
    <p class="small muted" style="margin-top:-4px">Weekends are not counted.</p>
    <div class="actions"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">${submit}</button></div>
  </form>`;
}

// ------------------------------------------------------------------ TEAM
SCREENS.team = {
  async render() {
    const team = await S.api.teamStatus();
    const groups = ['office', 'remote', 'site', 'away', 'out'].map((s) => [s, team.filter((t) => t.status === s)]).filter(([, l]) => l.length);
    const admin = isAdmin();
    return `<div class="page-head"><h1>Who's in</h1><span class="muted small">${fmtDay(new Date())}</span></div>
      <div class="stack">${groups.map(([s, list]) => `<div class="card"><div class="card-title"><h3>${STATUS[s].label}</h3>${chip(STATUS[s].cls, String(list.length))}</div>
        <ul class="list">${list.map((t) => {
          const inner = `${avatar(t.full_name, t.status)}<div class="grow"><div class="title">${esc(t.full_name)}</div>
            <div class="small muted">${[t.title, s === 'away' ? `${t.away_type ? TYPES[t.away_type] + ' · ' : ''}back after ${fmtShort(t.away_until)}` : t.since ? 'since ' + fmtTime(t.since) : ''].filter(Boolean).map(esc).join(' · ')}</div></div>`;
          return `<li>${admin ? `<a class="li-link" href="#/people/${t.user_id}">${inner}</a>` : inner}</li>`;
        }).join('')}</ul></div>`).join('')}</div>`;
  },
};

// ------------------------------------------------------------------ REQUESTS (admin)
SCREENS.requests = {
  admin: true,
  async render(filter = 'pending') {
    const [all, emps] = await Promise.all([S.api.requests({}), empMap()]);
    const t = todayStr();
    let list;
    if (filter === 'pending') list = all.filter((r) => r.status === 'pending').sort((a, b) => a.start_date.localeCompare(b.start_date));
    else if (filter === 'upcoming') list = all.filter((r) => r.status === 'approved' && r.end_date >= t).sort((a, b) => a.start_date.localeCompare(b.start_date));
    else list = all.slice(0, 200);
    S.pendingCount = all.filter((r) => r.status === 'pending').length;
    const card = (r) => {
      const e = emps[r.user_id];
      const overlaps = all.filter((o) => o.id !== r.id && o.status === 'approved' && o.start_date <= r.end_date && o.end_date >= r.start_date)
        .map((o) => emps[o.user_id]?.full_name).filter(Boolean);
      return `<div class="card"><div class="row" style="align-items:flex-start">${avatar(e?.full_name)}
        <div class="grow"><div class="row wrap" style="gap:6px"><strong>${esc(e?.full_name || 'Unknown')}</strong>${reqChip(r.status)}</div>
        <div style="margin-top:4px">${esc(TYPES[r.type])} · ${dateRange(r)} · <strong>${fmtNum(r.days)}</strong> day${r.days === 1 ? '' : 's'}</div>
        ${r.reason ? `<div class="small muted" style="margin-top:4px">“${esc(r.reason)}”</div>` : ''}
        ${r.created_by && r.created_by !== r.user_id ? '<div class="tiny muted" style="margin-top:4px">Recorded by an administrator</div>' : ''}
        ${r.review_note ? `<div class="small" style="margin-top:4px">Note: ${esc(r.review_note)}</div>` : ''}
        ${r.status === 'pending' && overlaps.length ? `<div class="tiny" style="margin-top:6px;color:var(--warn)">Also off during these dates: ${overlaps.map(esc).join(', ')}</div>` : ''}
        </div></div>
        ${r.status === 'pending' ? `<div class="row" style="margin-top:12px"><button class="btn block" data-act="review" data-id="${r.id}" data-decision="denied">Deny</button>
          <button class="btn primary block" data-act="review" data-id="${r.id}" data-decision="approved">Approve</button></div>`
        : r.status === 'approved' && r.end_date >= t ? `<div class="row" style="margin-top:10px;justify-content:flex-end"><button class="btn sm ghost-danger" data-act="review" data-id="${r.id}" data-decision="cancelled">Cancel this time off</button></div>` : ''}
      </div>`;
    };
    return `<div class="page-head"><h1>Time off</h1><button class="btn" data-act="record-absence">Record absence</button></div>
      <div class="filters">${[['pending', `Waiting (${S.pendingCount})`], ['upcoming', 'Approved & upcoming'], ['all', 'All history']].map(([k, v]) =>
        `<a class="btn sm ${k === filter ? 'on' : ''}" href="#/requests/${k}">${v}</a>`).join('')}</div>
      <div class="stack">${list.length ? list.map(card).join('') : `<div class="card empty">${filter === 'pending' ? 'All caught up — no requests waiting.' : 'Nothing here yet.'}</div>`}</div>`;
  },
};

// ------------------------------------------------------------------ PEOPLE (admin)
SCREENS.people = {
  admin: true,
  async render(id) {
    if (id) return personDetail(id);
    const [emps, invites, team] = await Promise.all([getEmployees(true), S.api.invites(), S.api.teamStatus()]);
    const st = Object.fromEntries(team.map((t) => [t.user_id, t.status]));
    const active = emps.filter((e) => e.active), inactive = emps.filter((e) => !e.active);
    const row = (e) => `<li><a class="li-link" href="#/people/${e.id}">${avatar(e.full_name, e.active ? st[e.id] : null)}
      <div class="grow"><div class="title">${esc(e.full_name)}</div><div class="small muted">${esc([e.title, e.department].filter(Boolean).join(' · ') || e.email)}</div></div>
      ${e.role === 'admin' ? chip('c-admin', 'Admin') : ''}${!e.active ? chip('c-inactive', 'No access') : ''}</a></li>`;
    return `<div class="page-head"><h1>People</h1><button class="btn primary" data-act="invite">+ Invite</button></div>
      <div class="stack">
      ${invites.length ? `<div class="card"><div class="card-title"><h3>Invites not used yet</h3></div><ul class="list">${invites.map((i) => `<li>
        <div class="grow"><div class="title" style="font-family:ui-monospace,monospace">${esc(i.code)}</div>
        <div class="small muted">${esc(i.full_name || i.email || 'Anyone with the link')} · ${i.role === 'admin' ? 'Admin · ' : ''}expires ${fmtShort(new Date(i.expires_at))}</div></div>
        <button class="btn sm" data-act="share-invite" data-code="${esc(i.code)}">Share</button>
        <button class="icon-btn" data-act="revoke-invite" data-code="${esc(i.code)}" aria-label="Revoke invite">✕</button></li>`).join('')}</ul></div>` : ''}
      <div class="card"><div class="card-title"><h3>Active (${active.length})</h3></div><ul class="list">${active.map(row).join('')}</ul></div>
      ${inactive.length ? `<details class="card"><summary style="cursor:pointer;font-weight:700">Former employees / no access (${inactive.length})</summary>
        <ul class="list" style="margin-top:8px">${inactive.map(row).join('')}</ul></details>` : ''}
      ${active.filter((e) => e.role === 'admin').length < 2 ? `<div class="banner warn"><div><strong>Tip:</strong> make a second trusted person an admin,
        so approvals and access changes don't stop when you're away.</div></div>` : ''}
      </div>`;
  },
};

async function personDetail(id) {
  const emps = await getEmployees(true);
  const p = emps.find((e) => e.id === id);
  if (!p) return '<div class="card empty">Employee not found.</div>';
  const y = new Date().getFullYear();
  const ws = weekStart();
  const [reqs, recent] = await Promise.all([
    S.api.requests({ userId: id }),
    S.api.entries({ userId: id, from: addDays(ws, -21) }),
  ]);
  const thisWeek = recent.filter((e) => new Date(e.clock_in) >= ws);
  return `<div class="page-head"><a class="btn sm" href="#/people">‹ People</a></div>
    <div class="stack">
    <div class="card"><div class="row" style="align-items:flex-start">${avatar(p.full_name)}<div class="grow">
      <h1 style="font-size:1.3rem">${esc(p.full_name)}</h1>
      <div class="muted small">${esc([p.title, p.department].filter(Boolean).join(' · '))}</div>
      <div class="small" style="margin-top:4px">${esc(p.email)}${p.phone ? ' · ' + esc(p.phone) : ''}</div>
      <div class="row wrap" style="gap:6px;margin-top:8px">${p.role === 'admin' ? chip('c-admin', 'Admin') : chip('', 'Employee')}
        ${p.active ? '' : chip('c-inactive', `Access removed ${p.deactivated_at ? fmtShort(new Date(p.deactivated_at)) : ''}`)}
        ${p.hire_date ? `<span class="chip">Started ${fmtShort(p.hire_date)} ${p.hire_date.slice(0, 4)}</span>` : ''}</div>
    </div></div>
    <div class="row wrap" style="margin-top:14px">
      <button class="btn sm" data-act="edit-person" data-id="${p.id}">Edit details</button>
      ${p.active ? `<button class="btn sm" data-act="record-absence" data-id="${p.id}">Record absence</button>
        <button class="btn sm" data-act="add-entry" data-id="${p.id}">Add hours</button>
        ${p.id !== S.me.id ? `<button class="btn sm ghost-danger" data-act="deactivate" data-id="${p.id}">Remove access</button>` : ''}`
        : `<button class="btn sm primary" data-act="reactivate" data-id="${p.id}">Restore access</button>`}
    </div></div>
    ${balanceCards(balances(p, reqs, y), y)}
    <div class="card"><div class="card-title"><h2>This week</h2><span class="muted">${fmtDur(sum(thisWeek, hoursOf))}</span></div>
      ${entryList(recent.slice(0, 25), true)}</div>
    <div class="card"><div class="card-title"><h2>Time off</h2></div>
      ${reqs.length ? `<ul class="list">${reqs.slice(0, 25).map((r) => `<li><div class="grow"><div class="title">${esc(TYPES[r.type])} · ${dateRange(r)}</div>
        <div class="small muted">${fmtNum(r.days)} day${r.days === 1 ? '' : 's'}${r.reason ? ' · ' + esc(r.reason) : ''}</div></div>${reqChip(r.status)}</li>`).join('')}</ul>`
        : '<div class="small muted">No time off recorded.</div>'}</div>
    </div>`;
}

function entryList(entries, editable, emps) {
  entries.forEach((e) => { S.entryCache[e.id] = e; });
  if (!entries.length) return '<div class="small muted">No hours recorded.</div>';
  return `<ul class="list">${entries.map((e) => `<li><div class="grow">
    ${emps ? `<div class="title">${esc(emps[e.user_id]?.full_name || '—')}</div>` : ''}
    <div class="${emps ? 'small' : 'title'}">${fmtDay(new Date(e.clock_in))} · ${fmtTime(e.clock_in)} – ${e.clock_out ? fmtTime(e.clock_out) : '<em>still in</em>'}</div>
    <div class="small muted">${LOCATIONS[e.work_location]} · ${fmtDur(hoursOf(e))}${e.edited_at ? ' · edited' : ''}${e.note ? ' · ' + esc(e.note) : ''}</div></div>
    ${editable ? `<button class="btn sm" data-act="edit-entry" data-id="${e.id}">Edit</button>` : ''}</li>`).join('')}</ul>`;
}

// ------------------------------------------------------------------ REPORTS (admin)
function reportRange() {
  const r = S.report;
  const today = startOfDay();
  const ws = weekStart();
  switch (r.preset) {
    case 'last-week': return [addDays(ws, -7), addDays(ws, -1)];
    case 'this-month': return [new Date(today.getFullYear(), today.getMonth(), 1), today];
    case 'last-month': return [new Date(today.getFullYear(), today.getMonth() - 1, 1), new Date(today.getFullYear(), today.getMonth(), 0)];
    case 'this-year': return [new Date(today.getFullYear(), 0, 1), today];
    case 'custom': return [r.from ? parseYmd(r.from) : ws, r.to ? parseYmd(r.to) : today];
    default: return [ws, addDays(ws, 6)];
  }
}

SCREENS.reports = {
  admin: true,
  async render() {
    const [from, to] = reportRange();
    const fromS = ymd(from), toS = ymd(to);
    const [emps, entries, reqs] = await Promise.all([
      getEmployees(true),
      S.api.entries({ userId: S.report.userId || undefined, from, to: addDays(to, 1) }),
      S.api.requests({ userId: S.report.userId || undefined, status: 'approved', overlapsFrom: fromS, overlapsTo: toS }),
    ]);
    const byId = Object.fromEntries(emps.map((e) => [e.id, e]));
    const people = emps.filter((e) => (S.report.userId ? e.id === S.report.userId : true)
      && (e.active || entries.some((x) => x.user_id === e.id) || reqs.some((x) => x.user_id === e.id)));
    const rows = people.map((p) => {
      const es = entries.filter((e) => e.user_id === p.id);
      const rs = reqs.filter((r) => r.user_id === p.id);
      const d = (types) => sum(rs.filter((r) => types.includes(r.type)), (r) => overlapDays(r, fromS, toS));
      return { p, hours: sum(es, hoursOf), days: new Set(es.map((e) => ymd(new Date(e.clock_in)))).size, open: es.some((e) => !e.clock_out),
        vacation: d(['vacation']), sick: d(['sick']), other: d(['personal', 'unpaid', 'other']) };
    });
    S.reportData = { rows, entries, byId, fromS, toS };
    const totals = { hours: sum(rows, (r) => r.hours), sick: sum(rows, (r) => r.sick), vacation: sum(rows, (r) => r.vacation), other: sum(rows, (r) => r.other) };
    const presets = [['this-week', 'This week'], ['last-week', 'Last week'], ['this-month', 'This month'], ['last-month', 'Last month'], ['this-year', 'This year'], ['custom', 'Custom']];
    return `<div class="page-head"><h1>Reports</h1><span class="muted small">${fmtShort(from)} – ${fmtShort(to)}, ${to.getFullYear()}</span></div>
      <div class="filters">${presets.map(([k, v]) => `<button class="btn sm ${S.report.preset === k ? 'on' : ''}" data-act="preset" data-preset="${k}">${v}</button>`).join('')}</div>
      <div class="card" style="margin-bottom:14px"><form data-form="report-filter" class="grid2">
        <label class="field" style="margin:0"><span>Employee</span><select name="userId" data-change="report-user"><option value="">Everyone</option>
          ${emps.map((e) => `<option value="${e.id}" ${S.report.userId === e.id ? 'selected' : ''}>${esc(e.full_name)}${e.active ? '' : ' (former)'}</option>`).join('')}</select></label>
        ${S.report.preset === 'custom' ? `<div class="grid2" style="gap:8px"><label class="field" style="margin:0"><span>From</span><input type="date" name="from" value="${fromS}" data-change="report-dates"></label>
          <label class="field" style="margin:0"><span>To</span><input type="date" name="to" value="${toS}" data-change="report-dates"></label></div>` : '<div></div>'}
      </form></div>
      <div class="stack">
      <div class="grid3">
        <div class="card stat"><div class="l">Hours worked</div><div class="n">${fmtNum(Math.round(totals.hours * 10) / 10)}</div></div>
        <div class="card stat"><div class="l">Sick days</div><div class="n" style="color:var(--away)">${fmtNum(totals.sick)}</div></div>
        <div class="card stat"><div class="l">Vacation + other</div><div class="n">${fmtNum(totals.vacation + totals.other)}</div></div>
      </div>
      <div class="card"><div class="card-title"><h2>Summary</h2><button class="btn sm" data-act="export-summary">Export CSV</button></div>
        <div class="table-wrap"><table><thead><tr><th>Employee</th><th class="num">Hours</th><th class="num">Days worked</th><th class="num">Sick</th><th class="num">Vacation</th><th class="num">Other off</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td><a href="#/people/${r.p.id}">${esc(r.p.full_name)}</a>${r.open ? ' <span class="tiny muted">(in now)</span>' : ''}</td>
          <td class="num">${fmtNum(Math.round(r.hours * 100) / 100)}</td><td class="num">${r.days}</td><td class="num">${fmtNum(r.sick)}</td>
          <td class="num">${fmtNum(r.vacation)}</td><td class="num">${fmtNum(r.other)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No data.</td></tr>'}</tbody></table></div>
        <p class="tiny muted" style="margin:10px 0 0">Days off count weekdays only. Hours for people still clocked in are counted up to now.</p></div>
      <div class="card"><div class="card-title"><h2>Time entries (${entries.length})</h2>
        <div class="row"><button class="btn sm" data-act="add-entry">Add</button><button class="btn sm" data-act="export-entries">Export CSV</button></div></div>
        ${entryList(entries.slice(0, 300), true, byId)}
        ${entries.length > 300 ? '<p class="small muted">Showing the latest 300 — export to see all.</p>' : ''}</div>
      </div>`;
  },
};

// ------------------------------------------------------------------ SETTINGS (admin)
SCREENS.settings = {
  admin: true,
  async render() {
    const [s, log, emps] = await Promise.all([S.api.settings(), S.api.audit(), empMap()]);
    S.settings = s;
    const name = (id) => esc(emps[id]?.full_name || 'Someone');
    const describe = (a) => {
      const d = a.details || {};
      switch (a.action) {
        case 'owner_account_created': return `${name(a.actor)} created the owner account`;
        case 'joined_with_invite': return `${name(a.target_user)} joined with an invite`;
        case 'invite_created': return `${name(a.actor)} created invite ${esc(d.code)}${d.email ? ' for ' + esc(d.email) : ''}`;
        case 'invite_revoked': return `${name(a.actor)} revoked invite ${esc(d.code)}`;
        case 'employee_updated': return `${name(a.actor)} updated ${name(a.target_user)}'s details`;
        case 'access_removed': return `${name(a.actor)} removed access for ${name(a.target_user)}${d.reason ? ' — ' + esc(d.reason) : ''}`;
        case 'access_restored': return `${name(a.actor)} restored access for ${name(a.target_user)}`;
        case 'entry_added': return `${name(a.actor)} added hours for ${name(a.target_user)} — ${esc(d.reason)}`;
        case 'entry_edited': return `${name(a.actor)} edited hours for ${name(a.target_user)} — ${esc(d.reason)}`;
        case 'entry_deleted': return `${name(a.actor)} deleted an entry for ${name(a.target_user)} — ${esc(d.reason)}`;
        case 'absence_recorded': return `${name(a.actor)} recorded ${esc(TYPES[d.type] || 'an')} absence for ${name(a.target_user)}`;
        case 'settings_updated': return `${name(a.actor)} changed company settings`;
        default:
          if (a.action.startsWith('time_off_')) return `${name(a.actor)} ${esc(a.action.slice(9))} ${name(a.target_user)}'s ${esc(TYPES[d.type] || '')} request`;
          return esc(a.action);
      }
    };
    return `<div class="page-head"><h1>Settings</h1></div><div class="stack">
      <div class="card"><form data-form="settings">
        <label class="field"><span>Company name</span><input name="company_name" value="${esc(s.company_name)}" required></label>
        <label class="field"><span>Company time zone</span><input name="timezone" value="${esc(s.timezone)}" required>
          <small>Used to decide what "today" is. Example: America/Winnipeg, America/Toronto, America/Vancouver.</small></label>
        <label class="check"><input type="checkbox" name="show_team_board" ${s.show_team_board ? 'checked' : ''}> Let employees see the "Who's in" board</label>
        <p class="small muted" style="margin:-8px 0 14px 30px">Employees only see In office / Remote / On site / Away — never the reason someone is away.</p>
        <div class="grid3">
          <label class="field"><span>Vacation days</span><input type="number" step="0.5" min="0" name="default_vacation_days" value="${s.default_vacation_days}"></label>
          <label class="field"><span>Sick days</span><input type="number" step="0.5" min="0" name="default_sick_days" value="${s.default_sick_days}"></label>
          <label class="field"><span>Long-shift alert (h)</span><input type="number" min="4" max="24" name="long_shift_alert_hours" value="${s.long_shift_alert_hours}"></label>
        </div>
        <p class="small muted" style="margin-top:-6px">Vacation and sick days are the yearly defaults for new people. Change each person's own amount on their profile.</p>
        <button class="btn primary" type="submit">Save settings</button>
      </form></div>
      <div class="card"><div class="card-title"><h2>Activity log</h2><span class="tiny muted">Admin changes are recorded permanently</span></div>
        ${log.length ? `<ul class="list">${log.map((a) => `<li><div class="grow"><div class="small">${describe(a)}</div>
          <div class="tiny muted">${fmtDateTime(a.created_at)}</div></div></li>`).join('')}</ul>` : '<div class="small muted">No activity yet.</div>'}</div>
      </div>`;
  },
};

// ------------------------------------------------------------------ ACCOUNT
SCREENS.account = {
  async render() {
    const ios = isIOS();
    return `<div class="page-head"><h1>My account</h1></div><div class="stack">
      <div class="card"><div class="row">${avatar(S.me.full_name)}<div class="grow"><div class="title">${esc(S.me.full_name)}</div>
        <div class="small muted">${esc(S.me.email)}</div></div>${S.me.role === 'admin' ? chip('c-admin', 'Admin') : ''}</div></div>
      <div class="card"><h2 style="margin-bottom:10px">Install on your phone</h2>
        ${isStandalone() ? '<div class="banner info">✓ Installed — you are using the app version.</div>' : ios ? `
          <ol class="small" style="padding-left:20px;margin:0">
            <li>Open this page in <strong>Safari</strong> (not inside Teams or another app).</li>
            <li>Tap the <strong>Share</strong> button (square with an arrow).</li>
            <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open Qlockedin from your home screen and sign in once.</li></ol>` : `
          ${S.installPrompt ? '<button class="btn primary block" data-act="install">Install Qlockedin</button><p class="small muted">Or:</p>' : ''}
          <ol class="small" style="padding-left:20px;margin:0">
            <li>Open this page in <strong>Chrome</strong>.</li>
            <li>Tap the <strong>⋮</strong> menu (top right).</li>
            <li>Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li></ol>`}
      </div>
      <div class="card"><h2 style="margin-bottom:10px">Change password</h2><form data-form="change-pw">
        <label class="field"><span>New password</span><input type="password" name="password" minlength="8" required autocomplete="new-password"></label>
        <button class="btn" type="submit">Update password</button></form></div>
      <button class="btn block ghost-danger" data-act="signout">Sign out</button>
    </div>`;
  },
};

// ------------------------------------------------------------------ menu
function showMenu() {
  if (document.querySelector('.menu')) { document.querySelector('.menu').remove(); return; }
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = `<div class="who"><div style="font-weight:700">${esc(S.me.full_name)}</div><div class="tiny muted">${esc(S.me.email)}</div></div>
    ${isAdmin() ? '<a href="#/hours">My hours</a><a href="#/timeoff">My time off</a><a href="#/settings">Settings &amp; activity log</a>' : ''}
    <a href="#/account">My account &amp; install</a>
    <button data-act="signout">Sign out</button>`;
  document.body.appendChild(m);
  setTimeout(() => document.addEventListener('click', function off(e) {
    if (!m.contains(e.target) || e.target.closest('a')) { m.remove(); document.removeEventListener('click', off); }
  }), 0);
}

// ------------------------------------------------------------------ modals
async function entryModal(entry, userId) {
  const emps = (await getEmployees()).filter((e) => e.active || (entry && e.id === entry.user_id));
  const e = entry || { user_id: userId || emps[0]?.id, clock_in: new Date(new Date().setHours(8, 0, 0, 0)).toISOString(), clock_out: new Date(new Date().setHours(16, 30, 0, 0)).toISOString(), work_location: 'office' };
  const person = emps.find((p) => p.id === e.user_id);
  openModal(`<h2>${entry ? 'Correct hours' : 'Add hours'}</h2><form data-form="entry">
    ${entry ? `<p class="muted" style="margin-top:-8px">${esc(person?.full_name)}</p>` : `<label class="field"><span>Employee</span><select name="user_id">${emps.map((p) =>
      `<option value="${p.id}" ${p.id === e.user_id ? 'selected' : ''}>${esc(p.full_name)}</option>`).join('')}</select></label>`}
    <label class="field"><span>Clock in</span><input type="datetime-local" name="clock_in" required value="${toLocalInput(e.clock_in)}"></label>
    <label class="field"><span>Clock out</span><input type="datetime-local" name="clock_out" value="${toLocalInput(e.clock_out)}"><small>Leave empty if they are still working.</small></label>
    <label class="field"><span>Location</span><select name="work_location">${Object.entries(LOCATIONS).map(([k, v]) => `<option value="${k}" ${k === e.work_location ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="field"><span>Note</span><input name="note" value="${esc(e.note || '')}"></label>
    <label class="field"><span>Reason for change (required)</span><input name="reason" required placeholder="e.g. Forgot to clock out — confirmed with employee"></label>
    <div class="actions">${entry ? '<button type="button" class="btn ghost-danger" data-act="delete-entry">Delete</button>' : '<button type="button" class="btn" data-act="close-modal">Cancel</button>'}
      <button class="btn primary" type="submit">Save</button></div></form>`, { entry, userId: e.user_id });
}

function inviteResult(inv) {
  const link = `${location.origin}${location.pathname}?invite=${encodeURIComponent(inv.code)}`;
  const msg = `You're invited to ${S.settings?.company_name || 'our'} Qlockedin app for clocking in and requesting time off.\n\n1. Open this link on your phone: ${link}\n2. Create your account (invite code: ${inv.code})\n3. Add it to your home screen when asked.\n\nThis invite expires ${new Date(inv.expires_at).toLocaleDateString()} and works once.`;
  openModal(`<h2>Invite ready</h2>
    <p class="small muted" style="margin-top:-8px">${esc(inv.full_name || inv.email || 'Anyone with this link')} · ${inv.role === 'admin' ? 'Administrator' : 'Employee'} · single use · expires ${fmtShort(new Date(inv.expires_at))}</p>
    <div class="code-box">${esc(inv.code)}</div>
    <div class="link-box">${esc(link)}</div>
    <p class="small muted">Send it to them privately (e.g. a Teams direct message). Don't post invite links in group chats.</p>
    <div class="actions" style="flex-wrap:wrap">
      <button class="btn" data-act="copy" data-text="${esc(link)}">Copy link</button>
      <button class="btn primary" data-act="copy" data-text="${esc(msg)}">Copy message</button>
      ${navigator.share ? `<button class="btn" data-act="native-share" data-text="${esc(msg)}">Share…</button>` : ''}
    </div>
    <button class="btn block" style="margin-top:10px" data-act="close-modal">Done</button>`);
}

// ------------------------------------------------------------------ actions
const ACT = {
  reload: () => render(),
  menu: () => showMenu(),
  'close-modal': () => closeModal(),
  auth: (el) => { S.authView = el.dataset.view; if (el.dataset.view !== 'join') S.setupOwner = false; render(); },
  'demo-login': (el) => S.api.demoSwitch(el.dataset.id),
  'confirm-yes': () => { const r = S.modal?.resolve; closeModal(); r?.(true); },
  'confirm-no': () => { const r = S.modal?.resolve; closeModal(); r?.(false); },
  'demo-reset': async () => { if (await confirmBox('Reset all demo data back to the sample company?', 'Reset demo', true)) { S.api.demoReset(); S.me = null; S.employees = null; location.hash = ''; render(); } },
  'dismiss-install': (el) => { ls.set('tc-install-dismissed', '1'); el.closest('.banner').remove(); },
  install: async () => { if (S.installPrompt) { S.installPrompt.prompt(); await S.installPrompt.userChoice; S.installPrompt = null; render(); } },
  signout: async () => { document.querySelector('.menu')?.remove(); await S.api.signOut(); },
  'clock-out': (el) => busy(el, async () => {
    const e = await S.api.clockOut();
    toast(`Clocked out · ${fmtDur(hoursOf(e))} this shift`);
    render();
  }),
  'new-request': () => openModal(requestForm('request', { title: 'Request time off', submit: 'Send request' })),
  'cancel-request': async (el) => { if (await confirmBox('Cancel this time-off request?', 'Cancel request', true)) busy(null, async () => { await S.api.cancelRequest(Number(el.dataset.id)); toast('Request cancelled'); render(); }); },
  review: async (el) => {
    const id = Number(el.dataset.id), decision = el.dataset.decision;
    const verb = { approved: 'Approve', denied: 'Deny', cancelled: 'Cancel approved time off' }[decision];
    openModal(`<h2>${verb}?</h2><form data-form="review">
      <label class="field"><span>Note to employee <span class="muted">(optional)</span></span><textarea name="note" maxlength="500"
        placeholder="${decision === 'denied' ? 'e.g. We are short-staffed that week — could you pick other dates?' : ''}"></textarea></label>
      <div class="actions"><button type="button" class="btn" data-act="close-modal">Back</button>
      <button class="btn ${decision === 'approved' ? 'primary' : 'danger'}" type="submit">${verb}</button></div></form>`, { id, decision });
  },
  'record-absence': async (el) => {
    const emps = (await getEmployees(true)).filter((e) => e.active);
    openModal(requestForm('absence', { employees: emps, title: 'Record an absence', submit: 'Save', admin: true }));
    if (el.dataset.id) document.querySelector('.modal select[name=userId]').value = el.dataset.id;
  },
  invite: () => openModal(`<h2>Invite someone</h2><form data-form="invite">
    <label class="field"><span>Their name <span class="muted">(optional)</span></span><input name="name" autocomplete="off"></label>
    <label class="field"><span>Their email <span class="muted">(optional)</span></span><input name="email" type="email" autocomplete="off">
      <small>If you fill this in, only this email address can use the invite. Recommended.</small></label>
    <div class="grid2"><label class="field"><span>Role</span><select name="role"><option value="employee">Employee</option><option value="admin">Administrator</option></select></label>
    <label class="field"><span>Valid for</span><select name="days"><option value="3">3 days</option><option value="7" selected>7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></label></div>
    <div class="actions"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Create invite</button></div></form>`),
  'share-invite': async (el) => { const inv = (await S.api.invites()).find((i) => i.code === el.dataset.code); if (inv) inviteResult(inv); },
  'revoke-invite': async (el) => { if (await confirmBox(`Revoke invite ${el.dataset.code}? The link will stop working.`, 'Revoke', true)) busy(null, async () => { await S.api.revokeInvite(el.dataset.code); toast('Invite revoked'); render(); }); },
  copy: (el) => copyText(el.dataset.text),
  'native-share': async (el) => { try { await navigator.share({ text: el.dataset.text }); } catch { /* cancelled */ } },
  'edit-person': async (el) => {
    const p = (await getEmployees()).find((e) => e.id === el.dataset.id);
    openModal(`<h2>Edit ${esc(p.full_name)}</h2><form data-form="person">
      <label class="field"><span>Full name</span><input name="full_name" value="${esc(p.full_name)}" required></label>
      <div class="grid2"><label class="field"><span>Job title</span><input name="title" value="${esc(p.title || '')}"></label>
      <label class="field"><span>Department</span><input name="department" value="${esc(p.department || '')}"></label></div>
      <div class="grid2"><label class="field"><span>Phone</span><input name="phone" type="tel" value="${esc(p.phone || '')}"></label>
      <label class="field"><span>Start date</span><input name="hire_date" type="date" value="${esc(p.hire_date || '')}"></label></div>
      <div class="grid2"><label class="field"><span>Vacation days / year</span><input name="vacation_days_per_year" type="number" step="0.5" min="0" value="${p.vacation_days_per_year}"></label>
      <label class="field"><span>Sick days / year</span><input name="sick_days_per_year" type="number" step="0.5" min="0" value="${p.sick_days_per_year}"></label></div>
      <label class="field"><span>Role</span><select name="role"><option value="employee" ${p.role === 'employee' ? 'selected' : ''}>Employee — sees only their own info</option>
        <option value="admin" ${p.role === 'admin' ? 'selected' : ''}>Administrator — sees and manages everyone</option></select></label>
      <div class="actions"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`, { id: p.id });
  },
  deactivate: async (el) => {
    const p = (await getEmployees()).find((e) => e.id === el.dataset.id);
    openModal(`<h2>Remove access for ${esc(p.full_name)}?</h2>
      <p class="small">They will be signed out of everything in the app and won't be able to see or do anything. Use this when someone leaves the company.</p>
      <ul class="small muted" style="padding-left:18px"><li>Their hours and time-off history are kept for payroll and records.</li>
      <li>If they're clocked in, their shift is closed now.</li><li>Their pending requests are cancelled.</li><li>You can restore access later.</li></ul>
      <form data-form="deactivate"><label class="field"><span>Reason <span class="muted">(optional, for the log)</span></span><input name="reason" placeholder="e.g. Last day Dec 20"></label>
      <div class="actions"><button type="button" class="btn" data-act="close-modal">Cancel</button><button class="btn danger" type="submit">Remove access</button></div></form>`, { id: p.id });
  },
  reactivate: (el) => busy(el, async () => { await S.api.setActive(el.dataset.id, true); toast('Access restored'); S.employees = null; render(); }),
  'edit-entry': async (el) => {
    const e = S.entryCache[Number(el.dataset.id)];
    if (e) entryModal(e); else toast('Entry not found — refresh and try again', true);
  },
  'add-entry': (el) => entryModal(null, el.dataset.id || S.report.userId || undefined),
  'delete-entry': async (el) => {
    const form = el.closest('form');
    const reason = form.reason.value.trim();
    if (!reason) { toast('Please type a reason first.', true); form.reason.focus(); return; }
    const id = S.modal.entry.id;
    if (!(await confirmBox('Delete this time entry? This is recorded in the activity log.', 'Delete', true))) return;
    busy(null, async () => { await S.api.deleteEntry(id, reason); toast('Entry deleted'); render(); });
  },
  preset: (el) => { S.report.preset = el.dataset.preset; if (S.report.preset === 'custom' && !S.report.from) { const [f, t] = [weekStart(), startOfDay()]; S.report.from = ymd(f); S.report.to = ymd(t); } render(); },
  'export-summary': () => {
    const { rows, fromS, toS } = S.reportData;
    download(`summary_${fromS}_to_${toS}.csv`, [['Employee', 'Email', 'Title', 'Hours', 'Days worked', 'Sick days', 'Vacation days', 'Other days off'],
      ...rows.map((r) => [r.p.full_name, r.p.email, r.p.title || '', r.hours.toFixed(2), r.days, r.sick, r.vacation, r.other])]);
  },
  'export-entries': () => {
    const { entries, byId, fromS, toS } = S.reportData;
    download(`timesheet_${fromS}_to_${toS}.csv`, [['Employee', 'Date', 'Clock in (24h)', 'Clock out (24h)', 'Hours', 'Location', 'Note', 'Edited by admin'],
      ...[...entries].reverse().map((e) => [byId[e.user_id]?.full_name || '', ymd(new Date(e.clock_in)), hhmm(e.clock_in), e.clock_out ? hhmm(e.clock_out) : 'still in',
        hoursOf(e).toFixed(2), LOCATIONS[e.work_location], e.note || '', e.edited_at ? 'yes' : ''])]);
  },
};

const CHANGE = {
  'demo-switch': (el) => S.api.demoSwitch(el.value),
  'report-user': (el) => { S.report.userId = el.value; render(); },
  'report-dates': (el) => { S.report[el.name] = el.value; if (S.report.from && S.report.to) render(); },
};

const FORMS = {
  login: async (f) => { await S.api.signIn(f.email.value, f.password.value); },
  join: async (f) => {
    const res = await S.api.signUp({ code: f.code?.value || 'OWNER', name: f.name.value, email: f.email.value, password: f.password.value });
    S.invite = null; S.setupOwner = false;
    if (res.needsConfirm) { S.authView = 'check-email'; render(); }
  },
  forgot: async (f) => { await S.api.resetPassword(f.email.value); toast('If that email has an account, a reset link is on its way.'); S.authView = 'login'; render(); },
  newpw: async (f) => { await S.api.updatePassword(f.password.value); toast('Password saved'); S.authView = 'login'; await loadMe(); render(); },
  'change-pw': async (f) => { await S.api.updatePassword(f.password.value); f.reset(); toast('Password updated'); },
  'clock-in': async (f) => {
    await S.api.clockIn(f.location.value, f.note.value);
    toast(`Clocked in · ${LOCATIONS[f.location.value]}`);
    render();
  },
  request: async (f) => {
    await S.api.requestTimeOff({ type: f.type.value, start: f.start.value, end: f.end.value, halfDay: f.halfDay.checked, reason: f.reason.value });
    closeModal(); toast('Request sent to your administrator'); render();
  },
  absence: async (f) => {
    await S.api.recordAbsence({ userId: f.userId.value, type: f.type.value, start: f.start.value, end: f.end.value, halfDay: f.halfDay.checked, note: f.reason.value });
    closeModal(); toast('Absence recorded'); render();
  },
  review: async (f) => {
    await S.api.reviewRequest(S.modal.id, S.modal.decision, f.note.value);
    const d = S.modal.decision; closeModal(); toast(d === 'approved' ? 'Approved' : d === 'denied' ? 'Denied' : 'Cancelled'); render();
  },
  invite: async (f) => {
    const inv = await S.api.createInvite({ role: f.role.value, email: f.email.value, name: f.name.value, days: Number(f.days.value) });
    inviteResult(inv);
    if (route()[0] === 'people') render();
  },
  person: async (f) => {
    const id = S.modal.id;
    const p = await S.api.updateEmployee({ id, full_name: f.full_name.value, title: f.title.value, department: f.department.value, phone: f.phone.value,
      role: f.role.value, hire_date: f.hire_date.value, vacation_days_per_year: Number(f.vacation_days_per_year.value), sick_days_per_year: Number(f.sick_days_per_year.value) });
    if (id === S.me.id) S.me = p;
    S.employees = null; closeModal(); toast('Saved'); render();
  },
  deactivate: async (f) => { await S.api.setActive(S.modal.id, false, f.reason.value); S.employees = null; closeModal(); toast('Access removed'); render(); },
  entry: async (f) => {
    const m = S.modal;
    await S.api.saveEntry({ id: m.entry?.id, user_id: m.entry ? m.entry.user_id : f.user_id.value, clock_in: fromLocalInput(f.clock_in.value),
      clock_out: fromLocalInput(f.clock_out.value), work_location: f.work_location.value, note: f.note.value }, f.reason.value);
    closeModal(); toast('Hours saved'); render();
  },
  settings: async (f) => {
    S.settings = await S.api.updateSettings({ company_name: f.company_name.value, timezone: f.timezone.value.trim(), show_team_board: f.show_team_board.checked,
      long_shift_alert_hours: Number(f.long_shift_alert_hours.value), default_vacation_days: Number(f.default_vacation_days.value), default_sick_days: Number(f.default_sick_days.value) });
    toast('Settings saved'); render();
  },
  'report-filter': async () => {},
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  ev.preventDefault();
  Promise.resolve(ACT[el.dataset.act]?.(el, ev)).catch(showError);
});
document.addEventListener('change', (ev) => {
  const el = ev.target.closest('[data-change]');
  if (el) Promise.resolve(CHANGE[el.dataset.change]?.(el)).catch(showError);
});
document.addEventListener('submit', (ev) => {
  const f = ev.target.closest('form[data-form]');
  if (!f) return;
  ev.preventDefault();
  const btn = ev.submitter || f.querySelector('[type=submit]');
  busy(btn, () => FORMS[f.dataset.form](f));
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

// ------------------------------------------------------------------ boot
async function loadMe() {
  const session = await S.api.session();
  if (!session) { S.me = null; return; }
  S.me = await S.api.me();
  if (S.me?.active) {
    try { S.settings = await S.api.settings(); } catch { S.settings = null; }
  }
}

async function boot() {
  const params = new URLSearchParams(location.search);
  if (params.get('invite')) { S.invite = params.get('invite').toUpperCase(); S.authView = 'join'; }
  if (params.get('setup') === 'owner') { S.setupOwner = true; S.authView = 'join'; }
  if (params.has('invite') || params.has('setup')) history.replaceState(null, '', location.pathname + location.hash);

  try {
    if (CFG.SUPABASE_URL && CFG.SUPABASE_KEY) {
      const { createSupabaseApi } = await import('./api-supabase.js');
      S.api = await createSupabaseApi(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);
    } else {
      S.api = createDemoApi();
    }
  } catch (e) {
    document.getElementById('app').innerHTML = `<div class="auth"><div class="card"><h1>Can't connect</h1>
      <p class="muted">Couldn't reach the server. Check your internet connection and try again.</p><p class="tiny muted">${esc(e.message)}</p>
      <button class="btn primary block" onclick="location.reload()">Retry</button></div></div>`;
    return;
  }

  S.api.onAuth(async (event) => {
    if (event === 'PASSWORD_RECOVERY') { S.authView = 'newpw'; S.me = null; render(); return; }
    if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') return;
    if (event === 'SIGNED_IN' && S.authView === 'newpw') return;
    if (event === 'SIGNED_OUT') { S.me = null; S.employees = null; S.authView = 'login'; render(); return; }
    if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
      const prev = S.me?.id;
      try { await loadMe(); } catch (e) { showError(e); }
      if (prev && prev === S.me?.id) return; // same person (e.g. session re-checked) — keep their screen
      S.employees = null; S.entryCache = {}; S.invite = null;
      if (location.hash && location.hash !== '#/home') location.hash = ''; else render();
    }
  });

  try { await loadMe(); } catch (e) { showError(e); S.me = null; }
  if (S.me && S.invite) { toast("You're already signed in. Sign out first to use a different invite."); S.invite = null; }
  render();

  // Refresh when the app comes back to the foreground (e.g. reopened from the home screen).
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.me && !document.querySelector('.modal-back') && ['home', 'team'].includes(route()[0])) render(); });
}

window.addEventListener('hashchange', () => { closeModal(); document.querySelector('.menu')?.remove(); render(); window.scrollTo(0, 0); });
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installPrompt = e; });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && window.top === window.self) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* optional */ });
}
boot();
