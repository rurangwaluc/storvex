'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');

const {
  reviewFlutterwaveTestSellerSubaccount: review
} = require('./marketplaceSellerSubaccountProviderReview');

const tenantId = 'tenant_test_123';
const subaccountId = 'RS_1234567890123456';
const secret = 'a'.repeat(64);

const env = {
  NODE_ENV: 'development',
  STORVEX_MARKETPLACE_FLW_SANDBOX: 'true',
  FLUTTERWAVE_LIVE_ENABLED: 'false',
  STORVEX_MARKETPLACE_FLW_TEST_SECRET: 'FLWSECK_TEST-mocked',
  STORVEX_SELLER_DESTINATION_HMAC_SECRET: secret
};

const fingerprint = (bank, account) =>
  createHmac('sha256', secret)
    .update(JSON.stringify([bank, account]))
    .digest('hex');

function candidate() {
  return {
    source: 'RESTRICTED_POSTGRES_TENANT_OWNERSHIP',
    tenantId,
    provider: 'FLUTTERWAVE',
    status: 'PENDING_VERIFICATION',
    countryCode: 'RW',
    currency: 'RWF',
    providerSubaccountId: subaccountId,
    settlementFingerprint: fingerprint('TESTBANK', '000123456'),
    splitCheckoutEnabled: false,
    payoutEnabled: false
  };
}

function providerRow() {
  return {
    subaccount_id: subaccountId,
    country: 'RW',
    account_bank: 'TESTBANK',
    account_number: '000123456',
    business_name: 'Test Seller'
  };
}

function response(rows = [providerRow()]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      status: 'success',
      data: rows,
      meta: {
        page_info: {
          current_page: 1,
          total_pages: 1
        }
      }
    })
  };
}

function args(overrides = {}) {
  return {
    tenantId,
    env,
    loadCandidate: async () => candidate(),
    fetchImpl: async () => response(),
    ...overrides
  };
}

test('matching provider listing remains review-only', async () => {
  const result = await review(args());
  assert.equal(result.providerListingMatched, true);
  assert.equal(result.destinationFingerprintMatched, true);
  assert.equal(result.providerBusinessIdentityVerified, false);
  assert.equal(result.splitCheckoutEnabled, false);
  assert.equal(result.postingAuthorized, false);
  assert.equal(result.payoutAuthorized, false);
  assert.equal(result.financialOperationsEnabled, false);
});

test('cross-tenant candidate denied before provider call', async () => {
  let calls = 0;
  await assert.rejects(
    review(args({
      loadCandidate: async () => ({
        ...candidate(),
        tenantId: 'another_tenant'
      }),
      fetchImpl: async () => {
        calls++;
        return response();
      }
    })),
    /SVX_SUBACCOUNT_REVIEW_DENIED/
  );
  assert.equal(calls, 0);
});

test('production mode denied before provider call', async () => {
  let calls = 0;
  await assert.rejects(
    review(args({
      env: {...env, NODE_ENV: 'production'},
      fetchImpl: async () => {
        calls++;
        return response();
      }
    })),
    /SVX_SUBACCOUNT_REVIEW_DENIED/
  );
  assert.equal(calls, 0);
});

test('live payment mode denied', async () => {
  await assert.rejects(
    review(args({
      env: {...env, FLUTTERWAVE_LIVE_ENABLED: 'true'}
    })),
    /SVX_SUBACCOUNT_REVIEW_DENIED/
  );
});

test('wrong settlement destination rejected', async () => {
  await assert.rejects(
    review(args({
      fetchImpl: async () => response([{
        ...providerRow(),
        account_number: '999999999'
      }])
    })),
    /SVX_SUBACCOUNT_DESTINATION_MISMATCH/
  );
});

test('duplicate provider subaccounts rejected', async () => {
  await assert.rejects(
    review(args({
      fetchImpl: async () =>
        response([providerRow(), providerRow()])
    })),
    /SVX_SUBACCOUNT_NOT_UNIQUELY_FOUND/
  );
});

test('incomplete pagination rejected', async () => {
  await assert.rejects(
    review(args({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'success',
          data: [providerRow()],
          meta: {
            page_info: {
              current_page: 1,
              total_pages: 2
            }
          }
        })
      })
    })),
    /SVX_SUBACCOUNT_RESPONSE_INCOMPLETE/
  );
});

test('provider rejection fails closed', async () => {
  await assert.rejects(
    review(args({
      fetchImpl: async () => ({
        ok: false,
        status: 400
      })
    })),
    /SVX_SUBACCOUNT_PROVIDER_UNAVAILABLE/
  );
});

test('provider network failure fails closed', async () => {
  await assert.rejects(
    review(args({
      fetchImpl: async () => {
        throw new Error('Network unavailable');
      }
    })),
    /SVX_SUBACCOUNT_PROVIDER_UNAVAILABLE/
  );
});

test('missing restricted ownership evidence denied', async () => {
  await assert.rejects(
    review(args({
      loadCandidate: async () => null
    })),
    /SVX_SUBACCOUNT_REVIEW_DENIED/
  );
});
