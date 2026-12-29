import Stripe from 'stripe';
import { rpc } from './_supabase.js';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Vercel doesn't parse body for webhooks — we need the raw body
export const config = {
  api: {
    bodyParser: false,
  },
};

function getRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const sig = req.headers['stripe-signature'];
  if (!sig) {
    return res.status(400).json({ error: 'Missing Stripe signature' });
  }

  let event;
  try {
    const rawBody = await getRawBody(req);
    event = stripe.webhooks.constructEvent(
      rawBody,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).json({ error: 'Invalid signature' });
  }

  // Handle the event
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const userId = session.client_reference_id;

    if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) {
      console.error('Webhook: No usable client_reference_id on session', session.id);
      return res.status(200).json({ received: true });
    }

    try {
      // Token pack or Pro upgrade, recorded once (the redirect check may get there first).
      const metadata = session.metadata || {};
      const isTokens = metadata.type === 'tokens';
      const result = await rpc('lb_record_payment', {
        p_session_id: session.id,
        p_uid: userId,
        p_type: isTokens ? 'tokens' : 'pro',
        p_tokens: isTokens ? (parseInt(metadata.tokens) || 50) : null,
        p_amount: session.amount_total,
        p_currency: session.currency,
        p_email: session.customer_details?.email || ''
      });
      console.log(`[Webhook] session=${session.id} user=${userId.substring(0, 8)} recorded=${result.recorded} ${result.reason || ''}`);
    } catch (err) {
      console.error('Webhook: Error processing payment:', err.message);
      // Return 500 so Stripe retries
      return res.status(500).json({ error: 'Error processing payment' });
    }
  }

  return res.status(200).json({ received: true });
}
