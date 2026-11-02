'use strict';
// BE-08 additive, UNMOUNTED integration draft. No production grants or posting.
const { randomUUID } = require('node:crypto');
const fail = () => { const e = new Error('BE08_INTEGRATION_DENIED'); e.code=e.message; throw e; };
const validId = v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const validPositiveBigint = v => { try { const n = BigInt(v); return n>0n && n<=9223372036854775807n && String(n)===String(v); } catch {return false;} };

// Only a trusted, locked order inspection may supply the initial subtotal;
// the database must revalidate it with the authoritative Request and approved policy.
async function createPolicyBoundIntentDraft({tx, preview, trustedContext} = {}) {
  if (!tx || typeof tx.$queryRaw!=='function' || !trustedContext ||
      trustedContext.source!=='TRUSTED_BACKEND_ORDER_INSPECTION' ||
      trustedContext.liveFinancialOperations!==false || !preview ||
      preview.financialOperationsEnabled!==false ||
      preview.paymentIntentCreationAuthorized!==false ||
      preview.providerCheckoutAuthorized!==false ||
      !validId(preview.tenantId) || !validId(preview.requestId) ||
      !validId(preview.idempotencyKey) || !validId(preview.policyId) ||
      preview.countryCode!=='RW' || preview.currency!=='RWF' ||
      !validPositiveBigint(preview.amount) ||
      !validPositiveBigint(preview.commissionBaseAmount) ||
      BigInt(preview.commissionBaseAmount)>BigInt(preview.amount)) fail();
  const intentId=randomUUID();
  let rows;
  try {
    rows=await tx.$queryRaw`SELECT * FROM public."marketplaceCreateOrReusePaymentIntentPolicyBoundDraft"(
      ${intentId}::text, ${preview.tenantId}::text, ${preview.requestId}::text,
      ${preview.idempotencyKey}::text, ${preview.countryCode}::text,
      ${preview.currency}::text, ${BigInt(preview.amount)}::bigint,
      ${preview.policyId}::text, ${BigInt(preview.commissionBaseAmount)}::bigint)`;
  } catch {fail();}
  if (!Array.isArray(rows)||rows.length!==1||!validId(rows[0]?.intentId)||
      typeof rows[0].created!=='boolean'||
      (rows[0].created && rows[0].intentId!==intentId)) fail();
  return Object.freeze({intentId:rows[0].intentId, created:rows[0].created,
      financialPostingAuthorized:false, financialOperationsEnabled:false});
}

// No arbitrary web request or caller-provided snapshot can authorize this.
// SQL must verify the immutable intent/transaction snapshot on the same DB connection.
async function inspectRealSchemaPostingDraft({tx, tenantId, verifiedTransactionId, trustedContext}={}) {
  if (!tx || typeof tx.$queryRaw!=='function' ||
      tx.__marketplaceRestrictedPostingExecutor!==true ||
      trustedContext?.source!=='TRUSTED_BACKEND_WORKER' ||
      trustedContext?.liveFinancialOperations!==false ||
      !validId(tenantId)||!validId(verifiedTransactionId)) fail();
  let rows;
  try {
    rows=await tx.$queryRaw`SELECT disposition, ledger_event_id, journal_lines FROM public."marketplacePostVerifiedPaymentRealSchemaDraft"(
      ${tenantId}::text, ${verifiedTransactionId}::text)`;
  } catch {fail();}
  if(!Array.isArray(rows)||rows.length!==1||
     !['NEW','DUPLICATE'].includes(rows[0]?.disposition)||
     !validId(rows[0]?.ledger_event_id)||
     !Number.isInteger(rows[0]?.journal_lines)||rows[0].journal_lines<2) fail();
  return Object.freeze({disposition:rows[0].disposition,
      ledgerEventId:rows[0].ledger_event_id, journalLines:rows[0].journal_lines,
      reviewOnly:true, productionAuthorized:false});
}
module.exports=Object.freeze({createPolicyBoundIntentDraft,inspectRealSchemaPostingDraft});
