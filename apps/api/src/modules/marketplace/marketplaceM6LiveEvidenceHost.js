"use strict";
/** Explicitly unmounted live evidence host. Never imports or mounts into the API router.
 * Requires dedicated database connection, independent committed-custody reader,
 * and externally supplied HTTPS-only provider transport. No ledger/payout API.
 */
const { createM6RestrictedEvidenceRecorder } = require('./marketplaceM6RestrictedEvidenceRecorder');
const { createM6LiveWebhookRouter } = require('./marketplaceM6LiveWebhookRouter');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fail(code){throw Object.assign(new Error(code),{code});}
function createM6LiveEvidenceHost({env={}, recorderDb, readerDb, loadCommitted, transport}={}){
  if(env.NODE_ENV!=='production'||env.STORVEX_M6_LIVE_PILOT_ENABLED!=='true'||
    env.FLUTTERWAVE_LIVE_ENABLED!=='true'||env.STORVEX_MARKETPLACE_FLW_SANDBOX==='true'||
    env.STORVEX_M6_LIVE_HTTP_WEBHOOK_READY!=='true'||
    !UUID.test(env.STORVEX_M6_LIVE_PILOT_TENANT_ID||''))fail('M6_LIVE_HOST_DISABLED');
  if(!recorderDb||typeof recorderDb.$transaction!=='function'||
     !readerDb||recorderDb===readerDb||
     typeof loadCommitted!=='function'||typeof transport!=='function')
    fail('M6_LIVE_HOST_DEPENDENCIES_REQUIRED');
  // Both dependencies must be independently configured by a reviewed server-only bootstrap.
  // No new route is mounted and no connection is opened by this factory.
  const recordEvidence=createM6RestrictedEvidenceRecorder({db:recorderDb});
  const router=createM6LiveWebhookRouter({env,loadCommitted,transport,recordEvidence});
  return Object.freeze({router,recordEvidence});
}
module.exports=Object.freeze({createM6LiveEvidenceHost});
