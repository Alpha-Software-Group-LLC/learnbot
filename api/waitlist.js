export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > 254) return null;
  const parts = email.split('@');
  if (parts.length !== 2 || parts[0].length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(parts[0])) return null;
  const labels = parts[1].split('.');
  if (labels.length < 2 || !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) || !/[a-z]/.test(labels.at(-1))) return null;
  return email;
}

export async function saveSignup(email, env = process.env, request = fetch) {
  if (env.VERCEL_ENV !== 'production') throw new Error('waitlist not enabled here');
  const key = env.LEARNBOT_SUPABASE_SECRET_KEY;
  const project = env.LEARNBOT_SUPABASE_URL;
  if (!key?.startsWith('sb_secret_') || !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/i.test(project || '')) {
    throw new Error('waitlist not configured');
  }
  const endpoint = new URL('/rest/v1/rpc/join_learnbot_waitlist', project);
  const response = await request(endpoint, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_email: email }),
    redirect: 'error',
    signal: AbortSignal.timeout(7000)
  });
  if (!response.ok) throw new Error('waitlist storage unavailable');
  const result = await response.json();
  if (typeof result !== 'boolean') throw new Error('unexpected waitlist response');
  return result;
}

export function createHandler(save = saveSignup) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    const headers = req.headers || {};
    const origin = headers.origin;
    if (headers['sec-fetch-site'] === 'cross-site' ||
        (origin && origin !== 'https://' + headers.host &&
                   origin !== 'http://' + headers.host)) {
      return res.status(403).json({ error: 'Origin not allowed' });
    }
    if (!/^application\/json(?:[;\s]|$)/i.test(headers['content-type'] || '')) {
      return res.status(415).json({ error: 'Unsupported format' });
    }
    if (Number(headers['content-length']) > 1024) {
      return res.status(413).json({ error: 'Request too large' });
    }
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(key => key !== 'email' && key !== 'website') ||
        (body.website != null && body.website !== '')) {
      return res.status(400).json({ error: 'Invalid signup' });
    }
    const email = normalizeEmail(body.email);
    if (!email) return res.status(400).json({ error: 'Enter a valid email address.' });
    try {
      const saved = await save(email);
      if (!saved) {
        res.setHeader('Retry-After', '3600');
        return res.status(429).json({ error: 'The waitlist is busy. Please try again later.' });
      }
      return res.status(200).json({ ok: true });
    } catch {
      // Do not log addresses, credential contents or raw provider errors.
      return res.status(503).json({ error: 'Could not save your signup. Please try again later.' });
    }
  };
}

export default createHandler();
