'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');

const ENDPOINT = 'https://api.flutterwave.com/v3/subaccounts';
const ID = /^RS_[A-Za-z0-9]{12,100}$/;
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/;

function deny(code = 'SVX_SUBACCOUNT_REVIEW_DENIED') {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function fingerprint(bank, account, secret) {
  if (
    typeof bank !== 'string' || !bank ||
    typeof account !== 'string' || !account
  ) deny();

  return createHmac('sha256', secret)
    .update(JSON.stringify([bank, account]))
    .digest('hex');
}

async function reviewFlutterwaveTestSellerSubaccount({
  tenantId,
  loadCandidate,
  env = {},
  fetchImpl,
  timeoutMs = 8000
} = {}) {

  if (
    !TOKEN.test(tenantId || '') ||
    typeof loadCandidate !== 'function' ||
    typeof fetchImpl !== 'function' ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1000 || timeoutMs > 15000 ||
    env.NODE_ENV !== 'development' ||
    env.STORVEX_MARKETPLACE_FLW_SANDBOX !== 'true' ||
    env.FLUTTERWAVE_LIVE_ENABLED !== 'false' ||
    !/^FLWSECK_TEST-[A-Za-z0-9_-]+$/.test(
      env.STORVEX_MARKETPLACE_FLW_TEST_SECRET || ''
    ) ||
    !/^[A-Za-z0-9_-]{32,}$/.test(
      env.STORVEX_SELLER_DESTINATION_HMAC_SECRET || ''
    )
  ) deny();

  const candidate = await loadCandidate(
    Object.freeze({ tenantId })
  );

  if (
    !candidate ||
    candidate.source !== 'RESTRICTED_POSTGRES_TENANT_OWNERSHIP' ||
    candidate.tenantId !== tenantId ||
    candidate.provider !== 'FLUTTERWAVE' ||
    candidate.status !== 'PENDING_VERIFICATION' ||
    candidate.countryCode !== 'RW' ||
    candidate.currency !== 'RWF' ||
    !ID.test(candidate.providerSubaccountId || '') ||
    !/^[a-f0-9]{64}$/.test(
      candidate.settlementFingerprint || ''
    ) ||
    candidate.splitCheckoutEnabled !== false ||
    candidate.payoutEnabled !== false
  ) deny();

  let response;

  try {
    response = await fetchImpl(ENDPOINT, {
      method: 'GET',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${
          env.STORVEX_MARKETPLACE_FLW_TEST_SECRET
        }`,
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch {
    deny('SVX_SUBACCOUNT_PROVIDER_UNAVAILABLE');
  }

  if (!response || response.ok !== true ||
      response.status !== 200) {
    deny('SVX_SUBACCOUNT_PROVIDER_UNAVAILABLE');
  }

  let body;
  try {
    body = await response.json();
  } catch {
    deny('SVX_SUBACCOUNT_RESPONSE_INVALID');
  }

  if (
    body?.status !== 'success' ||
    !Array.isArray(body.data) ||
    !body.meta?.page_info ||
    body.meta.page_info.total_pages !== 1 ||
    body.meta.page_info.current_page !== 1 ||
    body.data.length > 100
  ) deny('SVX_SUBACCOUNT_RESPONSE_INCOMPLETE');

  const matches = body.data.filter(
    item => item?.subaccount_id ===
      candidate.providerSubaccountId
  );

  if (matches.length !== 1) {
    deny('SVX_SUBACCOUNT_NOT_UNIQUELY_FOUND');
  }

  const found = matches[0];

  if (
    found.country !== 'RW' ||
    typeof found.account_bank !== 'string' ||
    typeof found.account_number !== 'string' ||
    typeof found.business_name !== 'string' ||
    !found.business_name
  ) deny('SVX_SUBACCOUNT_PROVIDER_MISMATCH');

  const actual = Buffer.from(fingerprint(
    found.account_bank,
    found.account_number,
    env.STORVEX_SELLER_DESTINATION_HMAC_SECRET
  ), 'hex');

  const expected = Buffer.from(
    candidate.settlementFingerprint, 'hex'
  );

  if (!timingSafeEqual(actual, expected)) {
    deny('SVX_SUBACCOUNT_DESTINATION_MISMATCH');
  }

  return Object.freeze({
    tenantId,
    provider: 'FLUTTERWAVE',
    providerSubaccountId: candidate.providerSubaccountId,
    providerListingMatched: true,
    destinationFingerprintMatched: true,
    providerBusinessIdentityVerified: false,
    providerFeeTermsVerified: false,
    settlementVerified: false,
    splitCheckoutEnabled: false,
    postingAuthorized: false,
    payoutAuthorized: false,
    financialOperationsEnabled: false,
    reviewOnly: true
  });
}

module.exports = Object.freeze({
  reviewFlutterwaveTestSellerSubaccount
});
