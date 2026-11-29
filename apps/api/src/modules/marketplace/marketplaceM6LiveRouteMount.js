"use strict";
/** M6 production webhook routing bridge.
 * Deliberately disabled without explicitly approved live flags AND a verified,
 * independently bootstrapped host installed by trusted server code.
 * Must mount BEFORE global express.json(), preserving provider raw bytes.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function createM6LiveRouteMount({ env = process.env, getHost } = {}) {
  if (typeof getHost !== "function") throw new Error("M6_HOST_RESOLVER_REQUIRED");
  return function m6LiveRouteMount(req, res, next) {
    if (req.method !== "POST" || req.path !== "/flutterwave/live-pilot-webhook") return next();
    res.set("Cache-Control", "no-store");
    if (env.NODE_ENV !== "production" ||
        env.STORVEX_M6_LIVE_PILOT_ENABLED !== "true" ||
        env.FLUTTERWAVE_LIVE_ENABLED !== "true" ||
        env.STORVEX_M6_LIVE_HTTP_WEBHOOK_READY !== "true" ||
        env.STORVEX_MARKETPLACE_FLW_SANDBOX === "true" ||
        !UUID.test(env.STORVEX_M6_LIVE_PILOT_TENANT_ID || "")) {
      return res.status(503).json({error:"LIVE_PILOT_UNAVAILABLE"});
    }
    const host = getHost(req);
    if (!host || typeof host.router !== "function") {
      return res.status(503).json({error:"LIVE_PILOT_UNAVAILABLE"});
    }
    // Host's own v3 signature validation, custody checks, and evidence recorder
    // remain authoritative. No payment/ledger/payout action is exposed here.
    return host.router(req, res, next);
  };
}
module.exports = Object.freeze({createM6LiveRouteMount});
