import Stripe from 'stripe';
import admin from 'firebase-admin';
import { createWebhookHandler } from './_webhook-core.js';
import { captureServerEvent } from './_posthog.js';

// Initialize Firebase Admin
if (!admin.apps.length) {
  const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
    ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)
    : null;

  admin.initializeApp(
    serviceAccount
      ? { credential: admin.credential.cert(serviceAccount) }
      : { projectId: process.env.FIREBASE_PROJECT_ID || 'learnbot-93edf' }
  );
}

const db = admin.firestore();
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

export default createWebhookHandler({
  constructEvent: (rawBody, sig) =>
    stripe.webhooks.constructEvent(rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET),
  getRawBody,
  db,
  capture: (payload) => captureServerEvent({ env: process.env, ...payload })
});
