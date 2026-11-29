'use strict';
/**
 * STORVEX M3: signed Flutterwave TEST webhook -> existing durable WEB-05 queue.
 * This is an unmounted factory: a trusted server bootstrap must inject a
 * restricted, committed attempt reader and the existing private lifecycle host.
 * The webhook NEVER establishes payment success or performs ledger writes.
 */
const { authenticate } = require('./marketplaceFlutterwaveWebhookVerification');
const REF = /^[A-Za-z0-9_-]{12,100}$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function reject(code){const e=new Error(code);e.code=code;throw e;}
function createM3SignedWebhookQueue({enabled=false,env=process.env,loadCommittedAttempt,host}={}) {
  if(enabled!==true || env.NODE_ENV!=='development' || env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
     env.FLUTTERWAVE_LIVE_ENABLED==='true' || env.STORVEX_M3_SIGNED_WEBHOOK_QUEUE_ENABLED!=='true')
    reject('SVX_M3_WEBHOOK_QUEUE_DISABLED');
  if(typeof loadCommittedAttempt!=='function' || typeof host?.enqueue!=='function')
    reject('SVX_M3_WEBHOOK_QUEUE_DEPENDENCIES_REQUIRED');
  return Object.freeze({
    async admit({headers,rawBody}={}) {
      // Authenticate the raw provider webhook before any database or queue access.
      const event=authenticate({headers,rawBody,env});
      if(!REF.test(event.reference||'') || !Number.isSafeInteger(event.transactionId))
        reject('SVX_M3_WEBHOOK_IDENTITY_DENIED');
      // This must be a committed, tenant-scoped read on a restricted DB connection.
      // Do not trust amount, tenant, status or provider from webhook JSON.
      // The restricted SQL boundary atomically binds this signed provider ID to
      // the committed attempt before WEB-05 evaluates queue eligibility. The
      // first binding is immutable; same-ID webhook replays are idempotent.
      const attempt=await loadCommittedAttempt(event.reference,event.transactionId);
      if(!attempt || attempt.source!=='RESTRICTED_POSTGRES_COMMITTED_ATTEMPT' ||
         attempt.reference!==event.reference || !ID.test(attempt.tenantId||'') ||
         !ID.test(attempt.recordId||'') || attempt.provider!=='FLUTTERWAVE' ||
         attempt.currency!=='RWF' || attempt.status!=='PENDING' ||
         attempt.providerTransactionId!==String(event.transactionId) ||
         attempt.tenantOwned!==true || attempt.stockReserved!==true ||
         attempt.financialOperationsEnabled!==false || attempt.payoutAuthorized!==false)
        reject('SVX_M3_WEBHOOK_ATTEMPT_DENIED');
      // Host independently authorizes this internal context using trusted DB
      // identity, and its producer commits a queue record before acknowledging.
      const ack=await host.enqueue(Object.freeze({kind:'PAYMENT',tenantId:attempt.tenantId,
        recordId:attempt.recordId, reference:event.reference,transactionId:event.transactionId}));
      if(!ack || !UUID.test(ack.jobId||'') ||
         !['PENDING','LEASED','DONE','EXHAUSTED'].includes(ack.state) ||
         ack.financialReleaseAuthorized!==false)
        reject('SVX_M3_WEBHOOK_QUEUE_NOT_COMMITTED');
      return Object.freeze({state:'QUEUED',jobId:ack.jobId,financialReleaseAuthorized:false,
        paymentVerified:false,ledgerPosted:false,payoutAuthorized:false});
    }
  });
}
/** Express adapter deliberately NOT mounted by default. HTTP 202 means
 * queued only; never paid. 503 on failures to avoid acknowledging lost events.
 */
function createM3SignedWebhookHttp(options){
  let queue;
  try {queue=createM3SignedWebhookQueue(options);} catch {queue=null;}
  return async (req,res)=>{
    if(!queue)return res.status(503).json({code:'SVX_M3_WEBHOOK_UNAVAILABLE'});
    try {
      const result=await queue.admit({headers:req.headers,rawBody:req.body});
      return res.status(202).json({code:'SVX_M3_WEBHOOK_QUEUED',jobId:result.jobId,paymentVerified:false});
    } catch {return res.status(503).json({code:'SVX_M3_WEBHOOK_UNAVAILABLE'});}
  };
}
module.exports=Object.freeze({createM3SignedWebhookQueue,createM3SignedWebhookHttp});
