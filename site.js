/* LearnBot site runtime: public config + consent-gated product analytics.
 *
 * - Loads /api/public-config once (purchase mode + PostHog project key).
 * - With no PostHog key: every call is a no-op, no banner, no PostHog request.
 * - With a key: nothing is sent and PostHog is not loaded until the visitor
 *   clicks "Allow analytics". Global Privacy Control or Do Not Track count as
 *   "No". Events raised before a choice wait in memory and are dropped if the
 *   visitor declines.
 * - Funnel events raised by the browser: visit, sign_up, checkout_started
 *   (and waitlist_joined in waitlist mode). "paid" is sent by the server from
 *   the Stripe webhook only.
 */
(function (root) {
  'use strict';

  var CONSENT_KEY = 'learnbot_analytics_consent';
  var DEFAULT_CONFIG = { purchaseMode: 'checkout', analytics: null };
  var MAX_QUEUE = 25;

  function createSite(env) {
    var w = env.window;
    var d = env.document;
    var nav = env.navigator || {};
    var storage = env.storage;
    var fetchImpl = env.fetch;

    var config = DEFAULT_CONFIG;
    var configLoaded = false;
    var consent = null; // 'granted' | 'denied' | null (undecided)
    var queue = [];
    var posthog = null;
    var listeners = [];
    var banner = null;

    function readStored() {
      try { var v = storage && storage.getItem(CONSENT_KEY); return v === 'granted' || v === 'denied' ? v : null; } catch (e) { return null; }
    }
    function writeStored(v) {
      try { if (storage) { if (v) storage.setItem(CONSENT_KEY, v); else storage.removeItem(CONSENT_KEY); } } catch (e) {}
    }
    function browserOptOut() {
      return nav.globalPrivacyControl === true || nav.doNotTrack === '1' || (w && w.doNotTrack === '1');
    }
    function enabled() { return Boolean(config.analytics && config.analytics.key); }

    consent = browserOptOut() ? 'denied' : readStored();

    function loadPosthog() {
      if (posthog || !enabled() || consent !== 'granted') return posthog;
      var ph = w.posthog;
      if (!ph) {
        // Official PostHog loader stub (queues calls until array.js loads).
        /* eslint-disable */
        !function(t,e){var o,n,p,r;e.__SV||(w.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(d,w.posthog||[]);
        /* eslint-enable */
        ph = w.posthog;
      }
      ph.init(config.analytics.key, {
        api_host: config.analytics.host,
        person_profiles: 'identified_only',
        autocapture: false,
        capture_pageview: false,
        capture_pageleave: false,
        disable_session_recording: true,
        disable_surveys: true,
        advanced_disable_feature_flags: true,
        // Query strings can carry referral codes or payment flags; keep paths only.
        before_send: function (e) {
          var p = e && e.properties;
          if (p && typeof p.$current_url === 'string') p.$current_url = p.$current_url.split(/[?#]/)[0];
          return e;
        }
      });
      posthog = ph;
      return posthog;
    }

    function dispatch(item) {
      var ph = loadPosthog();
      if (!ph) return;
      try {
        if (item.kind === 'identify') ph.identify(item.id, item.props || {});
        else ph.capture(item.event, item.props || {});
      } catch (e) {}
    }

    function enqueueOrSend(item) {
      if (consent === 'denied') return;
      if (configLoaded && !enabled()) return; // no key: no-op
      if (configLoaded && consent === 'granted') return dispatch(item);
      if (queue.length < MAX_QUEUE) queue.push(item); // wait for config and/or a choice
    }

    function flush() {
      if (!configLoaded) return;
      if (!enabled() || consent === 'denied') { queue = []; return; }
      if (consent !== 'granted') return;
      var items = queue; queue = [];
      for (var i = 0; i < items.length; i++) dispatch(items[i]);
    }

    function track(event, props) {
      if (typeof event !== 'string' || !event) return;
      enqueueOrSend({ kind: 'capture', event: event, props: props });
    }
    function identify(id, props) {
      if (!id) return;
      enqueueOrSend({ kind: 'identify', id: String(id), props: props });
    }

    function hideBanner() {
      if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
      banner = null;
    }

    function setConsent(value) {
      if (value !== 'granted' && value !== 'denied') return;
      if (value === 'granted' && browserOptOut()) value = 'denied';
      consent = value;
      writeStored(value);
      hideBanner();
      if (value === 'denied' && posthog) { try { posthog.opt_out_capturing(); } catch (e) {} }
      if (value === 'granted' && posthog) { try { posthog.opt_in_capturing(); } catch (e) {} }
      flush();
      for (var i = 0; i < listeners.length; i++) { try { listeners[i](value); } catch (e) {} }
    }

    function resetConsent() {
      if (browserOptOut()) return;
      consent = null;
      writeStored(null);
      showBanner();
    }

    function showBanner() {
      if (!d || !d.body || banner || !enabled() || consent) return;
      banner = d.createElement('div');
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', 'Analytics choice');
      banner.id = 'lb-consent';
      banner.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483000;max-width:560px;margin:0 auto;padding:14px 16px;border-radius:12px;background:#0f172a;color:#f8fafc;font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35);display:flex;flex-wrap:wrap;gap:10px;align-items:center';
      var text = d.createElement('p');
      text.style.cssText = 'margin:0;flex:1 1 260px';
      text.textContent = 'Can LearnBot count visits, sign-ups and purchases to improve the product? No ads, no session recordings, and nothing is sent unless you allow it.';
      var yes = d.createElement('button');
      yes.type = 'button';
      yes.textContent = 'Allow analytics';
      yes.style.cssText = 'border:0;border-radius:8px;padding:8px 12px;background:#67e8f9;color:#0f172a;font-weight:700;cursor:pointer';
      yes.onclick = function () { setConsent('granted'); };
      var no = d.createElement('button');
      no.type = 'button';
      no.textContent = 'No thanks';
      no.style.cssText = 'border:1px solid #64748b;border-radius:8px;padding:8px 12px;background:transparent;color:#f8fafc;cursor:pointer';
      no.onclick = function () { setConsent('denied'); };
      banner.appendChild(text); banner.appendChild(yes); banner.appendChild(no);
      d.body.appendChild(banner);
    }

    function normalizeConfig(raw) {
      var mode = raw && (raw.purchaseMode === 'waitlist' || raw.purchaseMode === 'checkout') ? raw.purchaseMode : 'checkout';
      var a = raw && raw.analytics;
      var analytics = a && typeof a.key === 'string' && /^phc_/.test(a.key) && typeof a.host === 'string' && /^https:\/\//.test(a.host) ? { key: a.key, host: a.host } : null;
      return { purchaseMode: mode, analytics: analytics };
    }

    var ready = (typeof fetchImpl === 'function'
      ? Promise.resolve().then(function () { return fetchImpl('/api/public-config', { credentials: 'same-origin' }); })
          .then(function (r) { return r && r.ok ? r.json() : DEFAULT_CONFIG; })
          .catch(function () { return DEFAULT_CONFIG; })
      : Promise.resolve(DEFAULT_CONFIG)
    ).then(function (raw) {
      config = normalizeConfig(raw);
      configLoaded = true;
      flush();
      if (enabled() && !consent) {
        if (d && d.readyState === 'loading') d.addEventListener('DOMContentLoaded', showBanner);
        else showBanner();
      }
      return { purchaseMode: config.purchaseMode, analyticsEnabled: enabled() };
    });

    return {
      ready: ready,
      track: track,
      identify: identify,
      setConsent: setConsent,
      resetConsent: resetConsent,
      getConsent: function () { return consent; },
      onConsentChange: function (fn) {
        if (typeof fn !== 'function') return function () {};
        listeners.push(fn);
        return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
      },
      getPurchaseMode: function () { return config.purchaseMode; },
      _queueLength: function () { return queue.length; }
    };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createSite: createSite, CONSENT_KEY: CONSENT_KEY };
  }

  if (root && root.document && !root.LearnBotSite) {
    var storage = null;
    try { storage = root.localStorage; } catch (e) {}
    var site = createSite({
      window: root,
      document: root.document,
      navigator: root.navigator,
      storage: storage,
      fetch: root.fetch ? root.fetch.bind(root) : null
    });
    root.LearnBotSite = site;
    // Back-compat helpers used across account.html.
    root.track = site.track;
    root.identifyUser = site.identify;
    // Funnel: visit (path only; query strings can carry referral codes).
    site.track('visit', { path: root.location ? root.location.pathname : '' });
  }
})(typeof window !== 'undefined' ? window : null);
