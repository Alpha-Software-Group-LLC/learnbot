// Server-side access to LearnBot's Supabase project. Files starting with "_"
// are not routes on Vercel. The secret key never leaves the server.
//
// Env (Vercel project settings):
//   LEARNBOT_SUPABASE_URL         https://<ref>.supabase.co
//   LEARNBOT_SUPABASE_SECRET_KEY  sb_secret_...  (bypasses row-level security)

export function supabaseConfig(env = process.env) {
  const key = env.LEARNBOT_SUPABASE_SECRET_KEY;
  const url = env.LEARNBOT_SUPABASE_URL;
  if (!key?.startsWith('sb_secret_') || !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/i.test(url || '')) {
    throw new Error('Supabase not configured');
  }
  return { key, url };
}

async function call(path, init, env, request) {
  const { key, url } = supabaseConfig(env);
  const response = await request(new URL(path, url), {
    ...init,
    headers: { apikey: key, 'Content-Type': 'application/json', ...(init.headers || {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(8000)
  });
  return response;
}

// Call a database function (supabase/migrations). Throws on any error.
export async function rpc(name, args, env = process.env, request = fetch) {
  if (!/^lb_[a-z_]+$/.test(name)) throw new Error('unexpected function');
  const response = await call(`/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(args) }, env, request);
  if (!response.ok) throw new Error(`Supabase ${name} failed (${response.status})`);
  return response.json();
}

// The signed-in person behind a request, from their Supabase access token.
// Returns { uid, email } or null. Never trusts a user id sent in the body.
export async function verifyUser(req, env = process.env, request = fetch) {
  const header = req.headers?.authorization || req.headers?.Authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token || token.length > 4096) return null;
  try {
    const response = await call('/auth/v1/user', { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, env, request);
    if (!response.ok) return null;
    const user = await response.json();
    return typeof user?.id === 'string' ? { uid: user.id, email: user.email || '' } : null;
  } catch {
    return null;
  }
}

// One user's record (the app's document), or null.
export async function getUserData(uid, env = process.env, request = fetch) {
  if (!/^[0-9a-f-]{36}$/i.test(uid || '')) return null;
  const response = await call(`/rest/v1/users?id=eq.${uid}&select=data`, { method: 'GET' }, env, request);
  if (!response.ok) throw new Error(`Supabase users read failed (${response.status})`);
  const rows = await response.json();
  return rows[0]?.data ?? null;
}
