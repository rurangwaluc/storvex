require("dotenv").config();
const app = require("./app");
const prisma = require("./config/database");
const {
  connectRedis,
  disconnectRedis,
} = require("./lib/cache/redisClient");
const { startWhatsAppBroadcastWorker, stopWhatsAppBroadcastWorker } = require("./modules/whatsapp/whatsapp.broadcasts.worker");

const {
  createSubscriptionNotificationWorker,
} = require("./modules/notifications/subscriptionNotificationWorker");

const subscriptionNotificationWorker =
  createSubscriptionNotificationWorker({ prisma });

const { bootstrapM3PrivateWebhookHost } = require('./modules/marketplace/marketplaceM3PrivateWebhookHost');
const { createM3RecoveryLoop } = require('./modules/marketplace/marketplaceM3RecoveryLoop');
const { bootstrapM6LiveEvidenceHost } = require('./modules/marketplace/marketplaceM6LiveHostBootstrap');
const { bootstrapM6BuyerReviewHost } = require('./modules/marketplace/marketplaceM6BuyerReviewBootstrap');
let m3WebhookCleanup = null;
let m6WebhookCleanup = null;
let m6BuyerReviewCleanup = null;
let m3RecoveryLoop = null;

const PORT = process.env.PORT || 5000;

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 Storvex backend running on port ${PORT}`);
  startWhatsAppBroadcastWorker();

  // The worker is disabled unless both worker and
  // preparation settings are explicitly enabled.
  subscriptionNotificationWorker.start();
  require('./modules/store/marketplaceBuyerEmailQueue').start();

  // Explicit TEST-only private host. Without two proven restricted DB logins,
  // the webhook route continues returning 503; no queue acknowledgement.
  void bootstrapM3PrivateWebhookHost({ env: process.env }).then(result => {
    if (!result) return;
    if (shuttingDown) { void result.close(); return; }
    app.locals.storvexM3WebhookHost = {
      host: result.host, loadCommittedAttempt: result.loadCommittedAttempt,
    };
    m3WebhookCleanup = result.close;
    if (typeof result.processOnce === 'function') {
      m3RecoveryLoop = createM3RecoveryLoop({enabled:true,env:process.env,
        processOnce:result.processOnce,onError:error=>{
          console.error('STORVEX M3 recovery retry scheduled:',error.code||'verification failed');
        }});
      m3RecoveryLoop.start();
    }
    console.log('STORVEX M3 TEST webhook host connected (verification queue only)');
  }).catch(error => {
    console.error('STORVEX M3 webhook host unavailable:', error.code || 'configuration failed');
  });
  // M6: disabled unless separately approved production roles, custody SQL,
  // and one-tenant authorization have all passed independent startup checks.
  // Never fall back to application Prisma or synthetic reservation fixtures.
  void bootstrapM6LiveEvidenceHost({env:process.env}).then(result=>{
    if(!result)return;
    if(shuttingDown){void result.close();return;}
    app.locals.storvexM6LiveEvidenceHost=result.host;
    m6WebhookCleanup=result.close;
    console.log('STORVEX M6 restricted live evidence host connected (review only)');
  }).catch(error=>{
    console.error('STORVEX M6 live evidence host unavailable:',error.code||'preflight denied');
  });
  // Isolated TEST/development buyer review host only. No auto-enable.
  // Never use the application Prisma connection or reuse the LIVE host.
  void bootstrapM6BuyerReviewHost({env:process.env}).then(result=>{
    if(!result)return;
    if(shuttingDown){void result.close();return;}
    if(Object.prototype.hasOwnProperty.call(app.locals,'storvexM6CustodyReview')){
      void result.close();return;
    }
    app.locals.storvexM6CustodyReview=result.host;
    m6BuyerReviewCleanup=result.close;
    console.log('STORVEX M6 isolated buyer custody review host connected');
  }).catch(error=>{
    console.error('STORVEX M6 isolated buyer host unavailable:',error.code||'preflight denied');
  });
  void connectRedis();
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(`Stopping Storvex API (${signal})...`);

  stopWhatsAppBroadcastWorker();

  // Stop scheduling immediately. Allow an active notification
  // run to finish before disconnecting the shared Prisma client.
  const subscriptionWorkerStopped =
    subscriptionNotificationWorker.stop();

  server.close(async () => {
    try {
      delete app.locals.storvexM3WebhookHost;
      await subscriptionWorkerStopped;
      await require('./modules/store/marketplaceBuyerEmailQueue').stop();
      if (m3RecoveryLoop) await m3RecoveryLoop.stop();
      if (m3WebhookCleanup) await m3WebhookCleanup();
      delete app.locals.storvexM6CustodyReview;
      if (m6BuyerReviewCleanup) await m6BuyerReviewCleanup();
      delete app.locals.storvexM6LiveEvidenceHost;
      if (m6WebhookCleanup) await m6WebhookCleanup();

      await Promise.allSettled([
        disconnectRedis(),
        prisma.$disconnect(),
      ]);
    } finally {
      process.exit(0);
    }
  });
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});
