"use strict";
// Review-only tenant ownership lookup. No provider calls, split instruction,
// verification promotion or financial permissions.
const SQL = 'SELECT public."marketplaceBuyerReadSellerSubaccountReview"($1,$2) AS candidate';
const ID = /^[A-Za-z0-9_-]{12,100}$/;
const SUB = /^RS_[A-Za-z0-9]{12,100}$/;
const SHA = /^[a-f0-9]{64}$/;
function denied(){const e=new Error('SELLER_OWNERSHIP_REVIEW_UNAVAILABLE');e.code=e.message;throw e;}
async function loadSellerOwnershipReview({attemptId,reference,restrictedDb,runRestricted}={}){
  if(!ID.test(attemptId||'')||!ID.test(reference||'')||
    restrictedDb?.roleVerified!==true||restrictedDb.canPostFinancials!==false||
    restrictedDb.canTransfer!==false||typeof runRestricted!=='function') denied();
  let rows;
  try {rows=await runRestricted(restrictedDb,{sql:SQL,params:[attemptId,reference]});}
  catch {denied();}
  if(!Array.isArray(rows)||rows.length!==1) denied();
  const c=rows[0]?.candidate;
  if(!c||c.source!=='RESTRICTED_POSTGRES_TENANT_OWNERSHIP'||
    c.reviewOnly!==true||c.checkoutAuthorized!==false||
    c.providerBusinessIdentityVerified!==false||c.settlementVerified!==false||
    c.splitCheckoutEnabled!==false||c.payoutEnabled!==false||
    c.financialOperationsEnabled!==false||c.provider!=='FLUTTERWAVE'||
    c.countryCode!=='RW'||c.currency!=='RWF'||
    !ID.test(c.tenantId||'')||!SUB.test(c.providerSubaccountId||'')||
    !SHA.test(c.settlementFingerprint||'')||
    !['PENDING_VERIFICATION','VERIFIED'].includes(c.status)||
    typeof c.verificationEvidenceId!=='string' && c.verificationEvidenceId!==null) denied();
  return Object.freeze({source:c.source,reviewOnly:true,tenantId:c.tenantId,
    provider:'FLUTTERWAVE',countryCode:'RW',currency:'RWF',status:c.status,
    providerSubaccountId:c.providerSubaccountId,
    settlementFingerprint:c.settlementFingerprint,
    verificationEvidenceId:c.verificationEvidenceId,
    providerBusinessIdentityVerified:false,settlementVerified:false,
    checkoutAuthorized:false,splitCheckoutEnabled:false,
    payoutEnabled:false,financialOperationsEnabled:false});
}
module.exports=Object.freeze({SQL,loadSellerOwnershipReview});
