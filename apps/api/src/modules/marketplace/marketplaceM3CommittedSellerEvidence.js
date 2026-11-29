"use strict";
// Checkout consumes ONLY a restricted, attempt-bound PostgreSQL authorization.
// This module does not approve sellers, perform provider verification or grant payouts.
const SQL = 'SELECT public."marketplaceBuyerReadAuthorizedSellerSplitEvidence"($1,$2) AS evidence';
const REF=/^[A-Za-z0-9_-]{12,100}$/;
const SUB=/^RS_[A-Za-z0-9]{12,100}$/;
function deny(){const e=new Error('M3_COMMITTED_SELLER_AUTHORITY_UNAVAILABLE');e.code=e.message;throw e;}
async function loadCommittedSellerSplitEvidence({custody,restrictedDb,runRestricted}={}){
  if(!custody || !REF.test(custody.attemptId||'') || !REF.test(custody.reference||'') ||
    restrictedDb?.roleVerified!==true || restrictedDb.canPostFinancials!==false ||
    restrictedDb.canTransfer!==false || typeof runRestricted!=='function') deny();
  let rows;
  try {rows=await runRestricted(restrictedDb,{sql:SQL,params:[custody.attemptId,custody.reference]});}
  catch {deny();}
  if(!Array.isArray(rows)||rows.length!==1)deny();
  const e=rows[0]?.evidence, p=e?.custody, s=e?.sellerSubaccount;
  // The SQL function must independently attest the committed seller evidence,
  // with no user-controlled tenant, payment terms, commission or destination.
  if(!e || e.source!=='RESTRICTED_POSTGRES_VERIFIED_SELLER_AUTHORITY' ||
    e.committed!==true || e.reviewOnly!==false ||
    e.providerEvidenceVerified!==true || e.feePolicyApproved!==true ||
    e.attemptId!==custody.attemptId || e.reference!==custody.reference ||
    !p || !s || p.source!=='RESTRICTED_POSTGRES_COMMITTED_CUSTODY' ||
    p.reference!==custody.reference || p.tenantId!==custody.tenantId ||
    p.amount!==custody.amount || p.commissionPolicyId!==custody.commissionPolicyId ||
    p.commissionRateBps!==300 || p.commissionRateBps!==custody.commissionRateBps ||
    p.commissionBaseKind!=='ITEM_SUBTOTAL' || p.policyApproved!==true ||
    p.policyStatus!=='APPROVED' || p.sellerBearsProviderFee!==true ||
    p.stockReserved!==true || p.paymentVerified!==false ||
    p.financialOperationsEnabled!==false || p.postingAuthorized!==false ||
    p.payoutAuthorized!==false || p.provider!=='FLUTTERWAVE' ||
    p.countryCode!=='RW' || p.currency!=='RWF' ||
    p.collectionMode!=='PLATFORM_COLLECTED' ||
    s.source!=='RESTRICTED_POSTGRES_TENANT_OWNERSHIP' ||
    s.tenantId!==custody.tenantId || s.provider!=='FLUTTERWAVE' ||
    s.countryCode!=='RW' || s.currency!=='RWF' || s.status!=='VERIFIED' ||
    !SUB.test(s.providerSubaccountId||'') ||
    s.reviewOnly!==false || s.providerBusinessIdentityVerified!==true ||
    s.settlementVerified!==true || s.checkoutAuthorized!==true ||
    s.payoutEnabled!==false || s.financialOperationsEnabled!==false ||
    typeof e.providerEvidenceId!=='string' || e.providerEvidenceId.length<12)deny();
  // Keep everything immutable and all financial posting/payout flags false.
  return Object.freeze({custody:Object.freeze({...p}),sellerSubaccount:Object.freeze({...s})});
}
module.exports=Object.freeze({SQL,loadCommittedSellerSplitEvidence});
