/* LearnBot's data and sign in on Supabase, with the small part of the Firebase
 * API that account.html uses, so the app itself barely changes.
 * Exposes window.lbBackend = { auth, db, FieldValue, sb }.
 * Needs window.supabase (supabase-js UMD) and window.LEARNBOT_SUPABASE =
 * { url, publishableKey }. The publishable key is meant to be public; access
 * is decided by row-level security (supabase/migrations).
 */
(function (root) {
  'use strict';

  function create(supabaseLib, cfg, env) {
    env = env || root;
    const sb = supabaseLib.createClient(cfg.url, cfg.publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
    });
    const origin = () => (env.location && env.location.origin) || 'https://learnbot.us';

    // ------------------------------------------------------------ errors
    const AUTH_CODES = {
      user_already_exists: 'auth/email-already-in-use',
      email_exists: 'auth/email-already-in-use',
      invalid_credentials: 'auth/wrong-password',
      weak_password: 'auth/weak-password',
      email_address_invalid: 'auth/invalid-email',
      validation_failed: 'auth/invalid-email',
      over_request_rate_limit: 'auth/too-many-requests',
      over_email_send_rate_limit: 'auth/too-many-requests',
      signup_disabled: 'auth/operation-not-allowed',
      email_provider_disabled: 'auth/operation-not-allowed',
      user_banned: 'auth/user-disabled'
    };
    function authError(err) {
      const e = new Error(err && err.message ? err.message : 'Sign in failed');
      e.code = AUTH_CODES[err && err.code] || (/already registered/i.test(e.message) ? 'auth/email-already-in-use'
        : /invalid login/i.test(e.message) ? 'auth/wrong-password' : 'auth/' + ((err && err.code) || 'unknown'));
      return e;
    }
    function dbError(err) {
      const e = new Error(err && err.message ? err.message : 'Database error');
      e.code = (err && err.code) || 'unknown';
      return e;
    }

    // ------------------------------------------------------------ auth
    function toUser(u) {
      if (!u) return null;
      const meta = u.user_metadata || {};
      return {
        uid: u.id,
        email: u.email || '',
        displayName: meta.full_name || meta.name || '',
        async getIdToken() {
          const { data, error } = await sb.auth.getSession();
          if (error || !data.session) throw authError(error || { message: 'Not signed in' });
          return data.session.access_token;
        }
      };
    }

    const auth = {
      currentUser: null,

      // Like Firebase: called once with the current state, then on sign in and sign out.
      onAuthStateChanged(callback) {
        let lastUid;
        const { data } = sb.auth.onAuthStateChange((event, session) => {
          const user = toUser(session && session.user);
          auth.currentUser = user;
          if (event === 'PASSWORD_RECOVERY') setTimeout(() => promptNewPassword(), 0);
          const uid = user ? user.uid : null;
          if (event === 'INITIAL_SESSION' || uid !== lastUid) {
            lastUid = uid;
            // Supabase asks not to call it again inside this callback; defer.
            setTimeout(() => callback(user), 0);
          }
        });
        return () => data.subscription.unsubscribe();
      },

      async createUserWithEmailAndPassword(email, password) {
        const { data, error } = await sb.auth.signUp({
          email, password, options: { emailRedirectTo: origin() + '/account' }
        });
        if (error) throw authError(error);
        if (!data.session) {
          const e = new Error('Check your email to confirm your account, then log in.');
          e.code = 'auth/email-confirmation-required';
          throw e;
        }
        auth.currentUser = toUser(data.user);
        return { user: auth.currentUser };
      },

      async signInWithEmailAndPassword(email, password) {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw authError(error);
        auth.currentUser = toUser(data.user);
        return { user: auth.currentUser };
      },

      // Google sign in leaves the page and comes back to /account, where
      // onAuthStateChanged loads the account. This promise never settles.
      async signInWithPopup() {
        const { error } = await sb.auth.signInWithOAuth({
          provider: 'google', options: { redirectTo: origin() + '/account' }
        });
        if (error) throw authError(error);
        return new Promise(() => {});
      },

      async signOut() {
        const { error } = await sb.auth.signOut();
        auth.currentUser = null;
        if (error) throw authError(error);
      },

      async sendPasswordResetEmail(email) {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: origin() + '/account' });
        if (error) throw authError(error);
      },

      // Supabase keeps the session in localStorage; "remember me" is kept as before.
      async setPersistence() {}
    };

    // The reset link signs the person in for one purpose: choosing a new password.
    function promptNewPassword() {
      const doc = env.document;
      if (!doc || doc.getElementById('lb-new-password')) return;
      const box = doc.createElement('div');
      box.id = 'lb-new-password';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-labelledby', 'lb-new-password-title');
      box.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7);font-family:inherit';
      box.innerHTML = '<form style="background:#0f172a;color:#fff;padding:24px;border-radius:16px;width:min(92vw,360px)">' +
        '<h2 id="lb-new-password-title" style="font-size:20px;font-weight:700;margin:0 0 12px">Choose a new password</h2>' +
        '<label style="display:block;font-size:14px;margin-bottom:6px" for="lb-np-input">New password (6 or more characters)</label>' +
        '<input id="lb-np-input" type="password" autocomplete="new-password" minlength="6" required style="width:100%;padding:10px;border-radius:8px;color:#000">' +
        '<p id="lb-np-msg" role="status" style="min-height:20px;font-size:14px;margin:8px 0"></p>' +
        '<button type="submit" style="width:100%;padding:10px;border-radius:8px;background:#14b8a6;color:#fff;font-weight:700">Save password</button></form>';
      doc.body.appendChild(box);
      const input = box.querySelector('input');
      const msg = box.querySelector('#lb-np-msg');
      input.focus();
      box.querySelector('form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (input.value.length < 6) { msg.textContent = 'Use at least 6 characters.'; return; }
        const { error } = await sb.auth.updateUser({ password: input.value });
        if (error) { msg.textContent = error.message; return; }
        msg.textContent = 'Saved. You are signed in.';
        setTimeout(() => box.remove(), 1200);
      });
    }

    // ------------------------------------------------------------ data
    const TABLES = { users: 'users', classrooms: 'classrooms', organizations: 'organizations', feedback: 'feedback' };
    const UNION = '__lbArrayUnion';

    const FieldValue = {
      arrayUnion(...items) { return { [UNION]: items }; }
    };

    function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

    // Apply update fields to a document. Supports arrayUnion and "a.b" paths.
    function apply(base, fields) {
      const out = JSON.parse(JSON.stringify(base || {}));
      for (const [path, value] of Object.entries(fields)) {
        const keys = path.split('.');
        let target = out;
        for (const k of keys.slice(0, -1)) {
          if (typeof target[k] !== 'object' || target[k] === null) target[k] = {};
          target = target[k];
        }
        const last = keys[keys.length - 1];
        if (value && typeof value === 'object' && UNION in value) {
          const arr = Array.isArray(target[last]) ? target[last] : [];
          for (const item of value[UNION]) if (!arr.some(x => same(x, item))) arr.push(item);
          target[last] = arr;
        } else if (value === undefined) {
          delete target[last];
        } else {
          target[last] = value;
        }
      }
      return out;
    }

    function snapshot(id, data, ref) {
      return { id, exists: data != null, ref, data: () => (data == null ? undefined : data) };
    }

    function newId() {
      const c = env.crypto || root.crypto;
      return c && c.randomUUID ? c.randomUUID().replace(/-/g, '').slice(0, 20)
        : Math.random().toString(36).slice(2) + Date.now().toString(36);
    }

    function collection(name) {
      const table = TABLES[name];
      if (!table) throw new Error('Unknown collection: ' + name);

      async function read(id) {
        const { data, error } = await sb.from(table).select('data').eq('id', id).maybeSingle();
        if (error) throw dbError(error);
        return data ? data.data : null;
      }
      async function write(id, data) {
        const { error } = await sb.from(table).upsert({ id, data }, { onConflict: 'id' });
        if (error) throw dbError(error);
      }

      function doc(id) {
        const docId = id || newId();
        const ref = {
          id: docId,
          async get() { return snapshot(docId, await read(docId), ref); },
          async set(data, options) {
            const base = options && options.merge ? await read(docId) : {};
            await write(docId, apply(base || {}, data));
          },
          async update(fields) {
            const current = await read(docId);
            if (current == null) {
              const e = new Error('No document to update: ' + name + '/' + docId);
              e.code = 'not-found';
              throw e;
            }
            await write(docId, apply(current, fields));
          }
        };
        return ref;
      }

      function query(filters, max) {
        return {
          where(field, op, value) {
            if (op !== '==') throw new Error('Only == queries are supported');
            return query(filters.concat([[field, value]]), max);
          },
          limit(n) { return query(filters, n); },
          async get() {
            let q = sb.from(table).select('id,data');
            for (const [field, value] of filters) q = q.eq('data->>' + field, String(value));
            if (max) q = q.limit(max);
            const { data, error } = await q;
            if (error) throw dbError(error);
            const docs = (data || []).map(row => snapshot(row.id, row.data, doc(row.id)));
            return { docs, empty: docs.length === 0, size: docs.length, forEach: fn => docs.forEach(fn) };
          }
        };
      }

      const base = query([], 0);
      return {
        doc,
        where: base.where,
        limit: base.limit,
        get: base.get,
        async add(data) {
          if (name === 'feedback') {
            const { error } = await sb.from(table).insert({ data });
            if (error) throw dbError(error);
            return { id: null };
          }
          const ref = doc();
          await ref.set(data);
          return ref;
        }
      };
    }

    async function rpc(fn, args) {
      const { data, error } = await sb.rpc(fn, args || {});
      if (error) throw dbError(error);
      return data;
    }

    return { auth, db: { collection, rpc }, FieldValue, sb, _apply: apply };
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { create };
  } else if (root.supabase && root.LEARNBOT_SUPABASE) {
    root.lbBackend = create(root.supabase, root.LEARNBOT_SUPABASE);
  }
})(typeof window !== 'undefined' ? window : globalThis);
