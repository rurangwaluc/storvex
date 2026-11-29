"use strict";
/** Production v3 webhook HTTP boundary. UNMOUNTED until separately reviewed bootstrap.
 * No direct SQL, no ledger posting, no settlement or payout authorization.
 */
const { createHash } = require('node:crypto');
const express = require('express');
const { reviewLiveWebhook } = require('./marketplaceM6LiveEvidence');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function createM6LiveWebhookRouter({env=process.env, loadCommitted, transport, recordEvidence}={}) {
  const router=express.Router();
  router.post('/flutterwave/live-pilot-webhook', express.raw({type:'application/json',limit:'64kb'}), async (req,res)=>{
    res.set('Cache-Control','no-store');
    const enabled=env.NODE_ENV==='production' && env.FLUTTERWAVE_LIVE_ENABLED==='true' &&
      env.STORVEX_M6_LIVE_PILOT_ENABLED==='true' && UUID.test(env.STORVEX_M6_LIVE_PILOT_TENANT_ID||'') &&
      env.STORVEX_M6_LIVE_HTTP_WEBHOOK_READY==='true' &&
      env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true';
    if(!enabled || typeof loadCommitted!=='function' || typeof transport!=='function' ||
       typeof recordEvidence!=='function') return res.status(503).json({error:'LIVE_PILOT_UNAVAILABLE'});
    try {
      const result=await reviewLiveWebhook({env,headers:req.headers,rawBody:req.body,
        loadCommitted,transport,recordEvidence});
      if(result.state!=='REVIEW_ONLY'||result.financialReleaseAuthorized!==false||
         result.payoutAuthorized!==false||result.ledgerPosted!==false)
        return res.status(503).json({error:'EVIDENCE_NOT_DURABLE'});
      return res.status(200).json({received:true,reviewOnly:true});
    } catch(e){
      // Never return tokens, provider details, internal evidence, identity, or raw payloads.
      if(/WEBHOOK_AUTH_DENIED|WEBHOOK_BODY_DENIED|WEBHOOK_EVENT_DENIED/.test(e?.code||''))
        return res.status(401).json({error:'WEBHOOK_REJECTED'});
      return res.status(503).json({error:'WEBHOOK_REVIEW_UNAVAILABLE'});
    }
  });
  return router;
}
module.exports=Object.freeze({createM6LiveWebhookRouter});
