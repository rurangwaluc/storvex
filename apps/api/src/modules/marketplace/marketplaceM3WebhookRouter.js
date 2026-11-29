"use strict";
const express = require("express");
const { createM3SignedWebhookHttp } = require("./marketplaceM3SignedWebhookQueue");

/**
 * Installed before global express.json() in app.js.
 * A private server bootstrap may set app.locals.storvexM3WebhookHost to
 * { host, loadCommittedAttempt }; neither is imported from public routes.
 * No default producer, provider verification or implicit financial activation.
 */
function createRouter({ host, loadCommittedAttempt, env = process.env } = {}) {
  const router = express.Router();
  const enabled = env.NODE_ENV === "development" &&
    env.STORVEX_MARKETPLACE_FLW_SANDBOX === "true" &&
    env.STORVEX_M3_SIGNED_WEBHOOK_QUEUE_ENABLED === "true" &&
    env.FLUTTERWAVE_LIVE_ENABLED !== "true";

  router.post(
    "/flutterwave/test-webhook",
    express.raw({ type: "application/json", limit: "64kb" }),
    async (req, res) => {
      // Only the private server may inject these callbacks. A missing host is
      // intentionally unavailable rather than accepting a lost webhook.
      const trusted = req.app?.locals?.storvexM3WebhookHost;
      const actualHost = host ?? trusted?.host;
      const actualLoader = loadCommittedAttempt ?? trusted?.loadCommittedAttempt;
      const handler = createM3SignedWebhookHttp({
        enabled, env, host: actualHost, loadCommittedAttempt: actualLoader,
      });
      return handler(req, res);
    },
  );
  return router;
}
module.exports = Object.freeze({ createRouter });
