"use strict";
/* STORVEX WEB-05: SQL adapter for an isolated, trusted provider worker only.
 * No route, login, credentials, finance release, or direct table access.
 * This adapter does NOT prove provider authenticity. Never expose captureEvidence
 * or its arguments as an HTTP or browser-controlled operation.
 */
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const PROVIDER_ID=/^[1-9][0-9]{0,18}$/;
const SHA=/^[0-9a-f]{64}$/;
const MONEY=/^[1-9][0-9]{0,18}$/;
const MAX=(1n<<63n)-1n;
function invalid(){const e=new Error('WEB05_CUSTODY_ADAPTER_REJECTED');e.code=e.message;throw e;}
function createCustodySqlAdapter({enabled=false,db}={}) {
  return Object.freeze({
    async captureEvidence(capture) {
      if (enabled!==true || typeof db?.$queryRaw!== 'function') invalid();
      if (!capture || !['PAYMENT','TRANSFER'].includes(capture.kind) ||
          typeof capture.tenantId!=='string'||!ID.test(capture.tenantId)||
          typeof capture.recordId!=='string'||!ID.test(capture.recordId)||
          capture.provider!=='FLUTTERWAVE'||
          typeof capture.providerId!=='string'||!PROVIDER_ID.test(capture.providerId)||
          capture.currency!=='RWF'||
          typeof capture.amount!=='string'||!MONEY.test(capture.amount)||
          BigInt(capture.amount)>MAX ||
          typeof capture.payloadSha256!=='string'||!SHA.test(capture.payloadSha256)||
          capture.verificationMethod!=='PROVIDER_REQUERY'||
          capture.financialReleaseAuthorized!==false ||
          typeof capture.verifiedAt!=='string'||
          !/^\d{4}-\d{2}-\d{2}T/.test(capture.verifiedAt)||
          !Number.isFinite(Date.parse(capture.verifiedAt))) invalid();
      const at=new Date(capture.verifiedAt);
      // Strictly bound: NEVER $queryRawUnsafe, concatenation, user-provided SQL.
      const rows=await db.$queryRaw`
        SELECT public."marketplaceWeb05CaptureEvidence"(
          ${capture.kind},${capture.tenantId},${capture.recordId},
          ${capture.provider},${capture.providerId},${capture.currency},
          ${BigInt(capture.amount)},${capture.payloadSha256},${at}
        ) AS result
      `;
      if(!Array.isArray(rows)||rows.length!==1) invalid();
      const result=rows[0]?.result;
      if(!result||!['NEW','DUPLICATE'].includes(result.disposition)||
         result.tenantId!==capture.tenantId||result.recordId!==capture.recordId||
         result.payloadSha256!==capture.payloadSha256||
         result.financialReleaseAuthorized!==false) invalid();
      return Object.freeze({disposition:result.disposition,tenantId:result.tenantId,
        recordId:result.recordId,payloadSha256:result.payloadSha256,
        financialReleaseAuthorized:false});
    }
  });
}
module.exports=Object.freeze({createCustodySqlAdapter});
