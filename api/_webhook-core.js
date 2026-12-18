// Stripe webhook logic with its dependencies injected, so it can be tested
// without Stripe, Firebase or the network. api/webhook.js wires the real ones.
//
// The funnel's "paid" event is emitted ONLY here, after Stripe's signature has
// been verified and the purchase has been fulfilled in Firestore. The client
// never reports "paid".

import { stableUuid } from './_posthog.js';

export const PAID_EVENT = 'paid';

// Only users who chose "Allow analytics" (stored on their user doc by the
// account page) are attributed. Everyone else: no event at all.
export function hasAnalyticsConsent(userData) {
  return Boolean(userData) && userData.analyticsConsent === 'granted';
}

export function paidEventFor(session, userId, metadata) {
  const type = metadata.type === 'tokens' ? 'tokens' : 'pro';
  const properties = {
    purchase_type: type,
    amount_total: typeof session.amount_total === 'number' ? session.amount_total : null,
    currency: session.currency || null,
    source: 'stripe_webhook'
  };
  if (type === 'tokens') properties.tokens = parseInt(metadata.tokens) || 50;
  return {
    event: PAID_EVENT,
    distinctId: userId,
    properties,
    uuid: stableUuid('stripe-checkout:' + session.id),
    timestamp: typeof session.created === 'number' ? new Date(session.created * 1000).toISOString() : undefined
  };
}

export function createWebhookHandler({ constructEvent, getRawBody, db, capture, log = console }) {
  return async function handler(req, res) {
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
      event = constructEvent(rawBody, sig);
    } catch (err) {
      log.error('Webhook signature verification failed:', err.message);
      return res.status(400).json({ error: 'Invalid signature' });
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const userId = session.client_reference_id;

      if (!userId) {
        log.error('Webhook: No client_reference_id on session', session.id);
        return res.status(200).json({ received: true });
      }

      log.log(`[Webhook] Payment completed for user=${userId}, session=${session.id}`);

      const metadata = session.metadata || {};
      const userRef = db.collection('users').doc(userId);
      let userData = null;

      try {
        if (metadata.type === 'tokens') {
          // Token pack purchase — credit tokens
          const tokenAmount = parseInt(metadata.tokens) || 50;
          const userDoc = await userRef.get();

          if (userDoc.exists) {
            userData = userDoc.data();
            const currentTokens = userData.learnTokens || 0;
            await userRef.update({
              learnTokens: currentTokens + tokenAmount,
              updatedAt: new Date().toISOString()
            });
            log.log(`[Webhook] Credited ${tokenAmount} tokens to user=${userId}`);
          }
        } else {
          // Pro upgrade (default)
          await userRef.update({
            isPro: true,
            upgradeDate: new Date().toISOString(),
            stripeSessionId: session.id,
            updatedAt: new Date().toISOString()
          });
          log.log(`[Webhook] Upgraded user=${userId} to Pro`);
        }

        // Log the payment for audit trail
        await db.collection('payments').doc(session.id).set({
          userId,
          type: metadata.type || 'pro',
          amount: session.amount_total,
          currency: session.currency,
          status: 'completed',
          stripeSessionId: session.id,
          customerEmail: session.customer_details?.email || '',
          createdAt: new Date().toISOString()
        });
      } catch (err) {
        log.error('Webhook: Error processing payment:', err);
        // Return 500 so Stripe retries
        return res.status(500).json({ error: 'Error processing payment' });
      }

      // Funnel: "paid". Fulfilment has already succeeded; nothing below may
      // change the response, so a PostHog outage can't trigger Stripe retries.
      if (session.payment_status === 'paid') {
        try {
          if (!userData) {
            const snap = await userRef.get();
            userData = snap.exists ? snap.data() : null;
          }
          if (hasAnalyticsConsent(userData)) {
            await capture(paidEventFor(session, userId, metadata));
          }
        } catch (err) {
          log.error('Webhook: analytics skipped:', err && err.message);
        }
      }
    }

    return res.status(200).json({ received: true });
  };
}
