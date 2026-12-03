import { createHash } from 'node:crypto';

const MAX_PER_HOUR = 120;
const HOUR_MS = 60 * 60 * 1000;
let cachedDb;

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

export async function saveSignup(db, email, now = Date.now()) {
  const digest = createHash('sha256').update(email).digest('hex');
  const entry = db.collection('learnbotLaunchWaitlist').doc(digest);
  const quota = db.collection('learnbotLaunchWaitlistControl').doc('hourly');
  return db.runTransaction(async tx => {
    const previous = await tx.get(entry);
    if (previous.exists) return true;
    const counter = await tx.get(quota);
    const hour = Math.floor(now / HOUR_MS);
    const rollup = counter.data();
    const count = rollup?.hour === hour ? rollup.count : 0;
    if (count >= MAX_PER_HOUR) return false;
    tx.set(quota, { hour, count: count + 1 });
    tx.create(entry, {
      email,
      joinedAt: new Date(now).toISOString(),
      source: 'learnbot-homepage',
      offer: 'lifetime-premium-5usd'
    });
    return true;
  });
}

async function persist(email) {
  // Preview environments must never submit to the live mailing list.
  if (process.env.VERCEL_ENV !== 'production') throw new Error('waitlist not enabled here');
  if (!cachedDb) {
    const { default: admin } = await import('firebase-admin');
    const json = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (!json) throw new Error('missing Firebase service account');
    const account = JSON.parse(json);
    if (account.project_id !== 'learnbot-93edf') throw new Error('unexpected Firebase project');
    const appName = 'learnbot-launch-waitlist';
    const existing = admin.apps.find(app => app?.name === appName);
    const app = existing || admin.initializeApp({
      credential: admin.credential.cert(account),
      projectId: account.project_id
    }, appName);
    cachedDb = app.firestore();
  }
  return saveSignup(cachedDb, email);
}

export function createHandler(save = persist) {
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
