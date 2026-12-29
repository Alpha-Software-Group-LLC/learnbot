import Stripe from 'stripe';
import { rpc, verifyUser, getUserData } from './_supabase.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Verify the Supabase access token
  const authUser = await verifyUser(req);
  if (!authUser) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  const verifiedUid = authUser.uid;

  // Check if user is already Pro
  let userData;
  try {
    userData = await getUserData(verifiedUid);
  } catch (err) {
    console.error('User read failed:', err.message);
    return res.status(500).json({ error: 'Payment verification failed' });
  }
  if (userData?.isPro) {
    return res.status(200).json({ isPro: true, alreadyPro: true });
  }

  // Check Stripe for completed checkout sessions for this user
  if (!process.env.STRIPE_SECRET_KEY) {
    console.error('STRIPE_SECRET_KEY not configured');
    return res.status(500).json({ error: 'Payment verification not configured' });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

  try {
    // Search for completed checkout sessions with this user's client_reference_id
    const sessions = await stripe.checkout.sessions.list({
      limit: 10,
    });

    const userSession = sessions.data.find(
      s => s.client_reference_id === verifiedUid
        && s.payment_status === 'paid'
    );

    if (!userSession) {
      return res.status(200).json({ isPro: false, message: 'No completed payment found' });
    }

    // Payment confirmed: record it once. The webhook may already have done so.
    const metadata = userSession.metadata || {};
    const isTokens = metadata.type === 'tokens';
    const tokenAmount = parseInt(metadata.tokens) || 50;
    const result = await rpc('lb_record_payment', {
      p_session_id: userSession.id,
      p_uid: verifiedUid,
      p_type: isTokens ? 'tokens' : 'pro',
      p_tokens: isTokens ? tokenAmount : null,
      p_amount: userSession.amount_total,
      p_currency: userSession.currency,
      p_email: userSession.customer_details?.email || ''
    });

    if (result.reason === 'NO_USER') {
      return res.status(404).json({ error: 'User account not found.' });
    }
    if (isTokens) {
      if (!result.recorded) {
        return res.status(200).json({ isPro: false, tokensAdded: false, message: 'Already credited' });
      }
      return res.status(200).json({ isPro: false, tokensAdded: true, tokens: tokenAmount });
    }
    return res.status(200).json({ isPro: true });

  } catch (err) {
    console.error('Stripe verification error:', err.message);
    return res.status(500).json({ error: 'Payment verification failed' });
  }
}
