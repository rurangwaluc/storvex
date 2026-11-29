'use strict';

const {
  reviewFlutterwaveTestSellerSubaccount
} = require('./marketplaceSellerSubaccountProviderReview');

const DB = 'storvex_m6_genuine_test_20261125_273de3';
const TENANT = '27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';
const SUB = 'RS_575B26FBA80F3118EFBB09F280FC2DC8';
const POLICY = 'svx_rw_3pct_gizmocean_v2';

function deny() {
  throw Object.assign(
    new Error('M6_SANDBOX_PLAN_DENIED'),
    { code: 'M6_SANDBOX_PLAN_DENIED' }
  );
}

function gate(env) {
  if (
    env.NODE_ENV !== 'development' ||
    env.STORVEX_M6_SANDBOX_PLAN_ENABLED !== 'true' ||
    env.STORVEX_MARKETPLACE_FLW_SANDBOX !== 'true' ||
    env.FLUTTERWAVE_LIVE_ENABLED !== 'false' ||
    env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED !== 'false' ||
    env.STORVEX_M6_LIVE_PILOT_ENABLED !== 'false'
  ) deny();

  let url;

  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    deny();
  }

  if (
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    url.pathname !== '/' + DB
  ) deny();
}

function money(value) {
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9][0-9]{0,15})$/.test(value)
  ) deny();

  const amount = BigInt(value);

  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) deny();

  return amount;
}

async function planM6SandboxSplit({
  env = process.env,
  readTrustedSnapshot,
  fetchImpl = globalThis.fetch
} = {}) {
  gate(env);

  if (typeof readTrustedSnapshot !== 'function') deny();

  const snapshot = await readTrustedSnapshot();
  const c = snapshot?.custody;
  const seller = snapshot?.sellerSubaccount;

  if (
    snapshot?.database !== DB ||
    snapshot?.roleVerified !== true ||
    snapshot?.canPostFinancials !== false ||
    snapshot?.canTransfer !== false ||
    !c ||
    !seller ||
    c.tenantId !== TENANT ||
    seller.tenantId !== TENANT ||
    seller.providerSubaccountId !== SUB ||
    seller.financialOperationsEnabled !== false ||
    c.source !== 'RESTRICTED_POSTGRES_COMMITTED_CUSTODY' ||
    c.provider !== 'FLUTTERWAVE' ||
    c.countryCode !== 'RW' ||
    c.currency !== 'RWF' ||
    c.collectionMode !== 'PLATFORM_COLLECTED' ||
    !/^svx_[A-Za-z0-9_-]{12,96}$/.test(c.reference || '') ||
    !c.attemptId ||
    !c.orderId ||
    c.commissionPolicyId !== POLICY ||
    c.policyApproved !== true ||
    c.policyStatus !== 'APPROVED' ||
    c.commissionRateBps !== 300 ||
    c.commissionBaseKind !== 'ITEM_SUBTOTAL' ||
    c.stockReserved !== true ||
    c.sellerBearsProviderFee !== true ||
    c.financialOperationsEnabled !== false ||
    c.paymentVerified !== false ||
    c.postingAuthorized !== false ||
    c.payoutAuthorized !== false
  ) deny();

  const gross = money(c.amount);
  const base = money(c.commissionBaseAmount);

  if (gross === 0n || base === 0n || base > gross) deny();

  const review = await reviewFlutterwaveTestSellerSubaccount({
    tenantId: TENANT,
    loadCandidate: async () => seller,
    env,
    fetchImpl
  });

  if (
    review.providerListingMatched !== true ||
    review.destinationFingerprintMatched !== true ||
    review.providerSubaccountId !== SUB ||
    review.reviewOnly !== true
  ) deny();

  const commission = (base * 300n + 5000n) / 10000n;

  return Object.freeze({
    mode: 'TEST',
    kind: 'SANDBOX_SPLIT_PLAN_ONLY',
    reference: c.reference,
    attemptId: c.attemptId,
    orderId: c.orderId,
    tenantId: TENANT,
    currency: 'RWF',
    amount: String(gross),
    commissionRateBps: 300,
    commissionBaseAmount: String(base),
    platformCommission: String(commission),
    sellerBeforeProviderFee: String(gross - commission),

    subaccounts: Object.freeze([
      Object.freeze({
        id: SUB,
        transaction_charge_type: 'flat',
        transaction_charge: String(commission)
      })
    ]),

    providerListingMatched: true,
    destinationFingerprintMatched: true,
    providerBusinessIdentityVerified: false,
    providerFeeTermsVerified: false,
    settlementVerified: false,
    providerCheckoutAuthorized: false,
    paymentVerified: false,
    postingAuthorized: false,
    payoutAuthorized: false,
    financialReleaseAuthorized: false
  });
}

module.exports = Object.freeze({
  planM6SandboxSplit
});
