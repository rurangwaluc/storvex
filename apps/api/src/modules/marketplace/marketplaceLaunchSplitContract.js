'use strict';
// Split instruction for Flutterwave TEST integration. Pure computation only.
// The caller MUST source custody and subaccount ownership from restricted PostgreSQL.
// This module never calls Flutterwave, creates an authorization, or posts money.
const ID = /^RS_[A-Za-z0-9]{8,100}$/;
const REF = /^[A-Za-z0-9_-]{12,100}$/;
const MONEY = /^(0|[1-9][0-9]{0,18})$/;
const MAX = 9223372036854775807n;
function deny() { throw Object.assign(new Error('SVX_SPLIT_CONTRACT_DENIED'), {code:'SVX_SPLIT_CONTRACT_DENIED'}); }
function integer(value, allowZero = true) {
  if (typeof value !== 'string' || !MONEY.test(value)) deny();
  const n=BigInt(value);
  if (n > MAX || (!allowZero && n === 0n)) deny();
  return n;
}
function makeLaunchSplitInstruction({custody, sellerSubaccount}={}) {
  if (!custody || custody.source !== 'RESTRICTED_POSTGRES_COMMITTED_CUSTODY' ||
    custody.provider !== 'FLUTTERWAVE' || custody.countryCode !== 'RW' || custody.currency !== 'RWF' ||
    custody.collectionMode !== 'PLATFORM_COLLECTED' || !REF.test(custody.reference||'') ||
    custody.policyApproved !== true || custody.policyStatus !== 'APPROVED' ||
    custody.commissionRateBps !== 300 || custody.commissionBaseKind !== 'ITEM_SUBTOTAL' ||
    custody.sellerBearsProviderFee !== true || custody.stockReserved !== true ||
    custody.financialOperationsEnabled !== false || custody.postingAuthorized !== false ||
    custody.payoutAuthorized !== false || custody.paymentVerified !== false ||
    !custody.tenantId || typeof custody.tenantId !== 'string' ||
    !custody.commissionPolicyId || typeof custody.commissionPolicyId !== 'string' ||
    !sellerSubaccount || sellerSubaccount.source !== 'RESTRICTED_POSTGRES_TENANT_OWNERSHIP' ||
    sellerSubaccount.tenantId !== custody.tenantId || sellerSubaccount.provider !== 'FLUTTERWAVE' ||
    sellerSubaccount.countryCode !== 'RW' || sellerSubaccount.currency !== 'RWF' ||
    sellerSubaccount.status !== 'VERIFIED' || !ID.test(sellerSubaccount.providerSubaccountId||'')) deny();
  const gross=integer(custody.amount,false), base=integer(custody.commissionBaseAmount);
  if (base > gross) deny();
  // RWF half-up rounding; delivery, when present, is excluded from the commission base.
  const commission=(base*300n+5000n)/10000n;
  if (commission>gross) deny();
  // Flutterwave's flat transaction_charge specifies the platform's flat amount.
  // The final provider processing fee and actual seller settlement MUST be independently verified.
  return Object.freeze({
    reference:custody.reference, currency:'RWF', amount:gross.toString(),
    commissionPolicyId:custody.commissionPolicyId, commissionRateBps:300,
    commissionBaseAmount:base.toString(), platformCommission:commission.toString(),
    subaccounts:Object.freeze([Object.freeze({
      id:sellerSubaccount.providerSubaccountId,
      transaction_charge_type:'flat',
      transaction_charge:commission.toString()
    })]),
    providerFeeAmount:null, sellerSettlementAmount:null,
    paymentVerified:false, settlementVerified:false, postingAuthorized:false,
    payoutAuthorized:false
  });
}
module.exports=Object.freeze({makeLaunchSplitInstruction});
