"use strict";
/* Standalone WEB-05 worker composition, not mounted by any HTTP route.
 * No environment/credential load, finance release, or privileged DB creation here.
 * The host must separately authenticate its job origin, isolate provider secrets,
 * use a dedicated restricted database connection and explicitly enable execution.
 */
const {reviewAndCapture} = require('./marketplaceWeb05EvidenceCaptureReview');
const {createCustodySqlAdapter} = require('./marketplaceWeb05CustodySqlAdapter');
function createWeb05CustodyWorker({enabled=false,db,loadExpected,transport,secretKey}={}) {
  // The closure holds all dependencies. Individual jobs cannot inject a
  // provider response, SQL client, secret, expected amounts or callback.
  const sql = createCustodySqlAdapter({enabled:enabled === true,db});
  return Object.freeze({
    async run(job) {
      if (enabled !== true) throw new Error('WEB05_WORKER_DISABLED');
      if (!job || Object.keys(job).sort().join(',') !== 'kind,recordId,tenantId')
        throw new Error('WEB05_JOB_SHAPE_INVALID');
      if (!['PAYMENT','TRANSFER'].includes(job.kind) ||
          typeof job.tenantId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(job.tenantId) ||
          typeof job.recordId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(job.recordId))
        throw new Error('WEB05_JOB_ID_INVALID');
      return reviewAndCapture({enabled:true,...job,loadExpected,transport,secretKey,
        captureEvidence: capture => sql.captureEvidence(capture)});
    }
  });
}
module.exports=Object.freeze({createWeb05CustodyWorker});
