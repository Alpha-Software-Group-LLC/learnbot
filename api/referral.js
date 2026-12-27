import { rpc, verifyUser } from './_supabase.js';

const REFERRAL_REWARD = 10; // tokens granted to both referrer and new user

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // === AUTH VERIFICATION — the caller is the newly-signed-up user ===
  const authUser = await verifyUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  const referralCode = (req.body && typeof req.body.referralCode === 'string')
    ? req.body.referralCode.trim().toLowerCase()
    : '';
  if (!referralCode || referralCode.length > 64) {
    return res.status(400).json({ error: 'Missing referral code' });
  }

  try {
    // One locked database call: credits both people exactly once, never yourself.
    const result = await rpc('lb_credit_referral', {
      p_uid: authUser.uid, p_code: referralCode, p_reward: REFERRAL_REWARD
    });
    if (result.credited) {
      return res.status(200).json({ credited: true, reward: REFERRAL_REWARD, tokensRemaining: result.balance });
    }
    const messages = {
      ALREADY: 'Referral already credited',
      NOT_FOUND: 'Referral code not found',
      SELF: 'Cannot refer yourself'
    };
    if (result.reason === 'NO_USER') return res.status(404).json({ error: 'Account not found.' });
    return res.status(200).json({ credited: false, message: messages[result.reason] || 'Not credited' });
  } catch (e) {
    console.error('Referral error:', e.message);
    return res.status(500).json({ error: 'Referral processing failed' });
  }
}
