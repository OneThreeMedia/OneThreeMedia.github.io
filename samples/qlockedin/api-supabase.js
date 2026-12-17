// Live backend: talks to your Supabase project.
// All security is enforced by the database (see supabase/schema.sql),
// so nothing in this file is trusted — it only calls what the database allows.

const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

function friendly(error) {
  const msg = (error && (error.message || error.error_description)) || String(error);
  if (/Database error saving new user|INVALID_INVITE/i.test(msg)) {
    return new Error("That invite code isn't valid, has expired, or was already used. Ask your administrator for a new invite link.");
  }
  if (/Invalid login credentials/i.test(msg)) return new Error('Email or password is incorrect.');
  if (/User already registered/i.test(msg)) return new Error('An account with this email already exists. Try signing in instead.');
  if (/Email not confirmed/i.test(msg)) return new Error('Please confirm your email first — check your inbox for the link.');
  if (/Password should be/i.test(msg)) return new Error('Password must be at least 8 characters.');
  if (/rate limit/i.test(msg)) return new Error('Too many attempts. Please wait a few minutes and try again.');
  if (/one_open_entry_per_user/i.test(msg)) return new Error('This person already has an open shift. Add a clock-out time to one of them.');
  if (/time_entries_check/i.test(msg)) return new Error('Clock-out must be after clock-in.');
  if (/time_off_requests_check/i.test(msg)) return new Error('Please check the dates (a half day must be a single date).');
  if (/JWT|not authenticated/i.test(msg)) return new Error('Your session expired. Please sign in again.');
  return new Error(msg);
}

export async function createSupabaseApi(url, key) {
  const { createClient } = await import(SUPABASE_CDN);
  const sb = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
  });

  const run = async (promise) => {
    const { data, error } = await promise;
    if (error) throw friendly(error);
    return data;
  };
  const rpc = (fn, args) => run(sb.rpc(fn, args));

  // Supabase returns at most 1000 rows per request; page through larger results.
  const fetchAll = async (build) => {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = await run(build().range(from, from + 999));
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  };

  const appUrl = () => location.origin + location.pathname;
  let cachedUserId = null;

  const api = {
    mode: 'live',

    // ---- auth ----
    async session() {
      const { data } = await sb.auth.getSession();
      cachedUserId = data.session?.user?.id || null;
      return data.session;
    },
    onAuth(cb) {
      sb.auth.onAuthStateChange((event, session) => {
        cachedUserId = session?.user?.id || null;
        cb(event, session);
      });
    },
    async signIn(email, password) {
      await run(sb.auth.signInWithPassword({ email: email.trim(), password }));
    },
    async signUp({ code, name, email, password }) {
      const data = await run(sb.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { invite_code: code.trim().toUpperCase(), full_name: name.trim() }, emailRedirectTo: appUrl() },
      }));
      return { needsConfirm: !data.session };
    },
    async signOut() { await sb.auth.signOut(); cachedUserId = null; },
    async resetPassword(email) {
      await run(sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl() }));
    },
    async updatePassword(password) { await run(sb.auth.updateUser({ password })); },

    // ---- me ----
    async me() {
      if (!cachedUserId) await api.session();
      return run(sb.from('profiles').select('*').eq('id', cachedUserId).maybeSingle());
    },
    settings: () => run(sb.from('company_settings').select('*').eq('id', 1).single()),

    // ---- time ----
    openEntry: (userId) =>
      run(sb.from('time_entries').select('*').eq('user_id', userId).is('clock_out', null).maybeSingle()),
    entries: ({ userId, from, to } = {}) => fetchAll(() => {
      let q = sb.from('time_entries').select('*').order('clock_in', { ascending: false });
      if (userId) q = q.eq('user_id', userId);
      if (from) q = q.gte('clock_in', from.toISOString());
      if (to) q = q.lt('clock_in', to.toISOString());
      return q;
    }),
    openEntries: () => run(sb.from('time_entries').select('*').is('clock_out', null)),
    clockIn: (location, note) => rpc('clock_in', { p_location: location, p_note: note || null }),
    clockOut: (note) => rpc('clock_out', { p_note: note || null }),

    // ---- time off ----
    requests: ({ userId, status, overlapsFrom, overlapsTo } = {}) => fetchAll(() => {
      let q = sb.from('time_off_requests').select('*').order('start_date', { ascending: false });
      if (userId) q = q.eq('user_id', userId);
      if (status) q = Array.isArray(status) ? q.in('status', status) : q.eq('status', status);
      if (overlapsFrom) q = q.gte('end_date', overlapsFrom);
      if (overlapsTo) q = q.lte('start_date', overlapsTo);
      return q;
    }),
    requestTimeOff: ({ type, start, end, halfDay, reason }) =>
      rpc('request_time_off', { p_type: type, p_start: start, p_end: end, p_half_day: !!halfDay, p_reason: reason || null }),
    cancelRequest: (id) => rpc('cancel_time_off', { p_id: id }),
    teamStatus: () => rpc('team_status'),

    // ---- admin ----
    employees: () => run(sb.from('profiles').select('*').order('full_name')),
    updateEmployee: (p) => rpc('admin_update_employee', {
      p_id: p.id, p_full_name: p.full_name, p_title: p.title, p_department: p.department, p_phone: p.phone,
      p_role: p.role, p_hire_date: p.hire_date || null,
      p_vacation: p.vacation_days_per_year, p_sick: p.sick_days_per_year,
    }),
    setActive: (id, active, reason) => rpc('admin_set_active', { p_id: id, p_active: active, p_reason: reason || null }),
    createInvite: ({ role, email, name, days }) =>
      rpc('admin_create_invite', { p_role: role, p_email: email || null, p_full_name: name || null, p_days_valid: days }),
    invites: () => run(sb.from('invites').select('*').is('used_by', null).eq('revoked', false)
      .gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false })),
    revokeInvite: (code) => rpc('admin_revoke_invite', { p_code: code }),
    saveEntry: (e, reason) => rpc('admin_save_entry', {
      p_id: e.id || null, p_user_id: e.user_id, p_clock_in: e.clock_in, p_clock_out: e.clock_out || null,
      p_location: e.work_location, p_note: e.note || null, p_reason: reason,
    }),
    deleteEntry: (id, reason) => rpc('admin_delete_entry', { p_id: id, p_reason: reason }),
    reviewRequest: (id, status, note) => rpc('review_time_off', { p_id: id, p_status: status, p_note: note || null }),
    recordAbsence: ({ userId, type, start, end, halfDay, note }) => rpc('admin_record_absence', {
      p_user_id: userId, p_type: type, p_start: start, p_end: end, p_half_day: !!halfDay, p_note: note || null,
    }),
    updateSettings: (s) => rpc('admin_update_settings', {
      p_company_name: s.company_name, p_timezone: s.timezone, p_show_team_board: s.show_team_board,
      p_long_shift_alert_hours: s.long_shift_alert_hours,
      p_default_vacation_days: s.default_vacation_days, p_default_sick_days: s.default_sick_days,
    }),
    audit: () => run(sb.from('audit_log').select('*').order('id', { ascending: false }).limit(300)),
  };
  return api;
}
