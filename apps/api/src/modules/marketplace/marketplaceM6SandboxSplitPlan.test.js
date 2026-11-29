'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');

const {
  planM6SandboxSplit
} = require('./marketplaceM6SandboxSplitPlan');

function fixture() {
  const tenantId = '27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';
  const id = 'RS_575B26FBA80F3118EFBB09F280FC2DC8';
  const secret = 'a'.repeat(64);
  const database = 'storvex_m6_genuine_test_20261125_273de3';

  const env = {
    NODE_ENV: 'development',
    STORVEX_M6_SANDBOX_PLAN_ENABLED: 'true',
    STORVEX_MARKETPLACE_FLW_SANDBOX: 'true',
    FLUTTERWAVE_LIVE_ENABLED: 'false',
    STORVEX_MARKETPLACE_FLW_LIVE_ENABLED: 'false',
    STORVEX_M6_LIVE_PILOT_ENABLED: 'false',
    DATABASE_URL: 'postgresql://localhost/' + database,
    STORVEX_MARKETPLACE_FLW_TEST_SECRET: 'FLWSECK_TEST-fixture',
    STORVEX_SELLER_DESTINATION_HMAC_SECRET: secret
  };

  const snapshot = {
    database,
    roleVerified: true,
    canPostFinancials: false,
    canTransfer: false,

    custody: {
      source: 'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',
      tenantId,
      provider: 'FLUTTERWAVE',
      countryCode: 'RW',
      currency: 'RWF',
      collectionMode: 'PLATFORM_COLLECTED',
      reference: 'svx_test_ref_123456789',
      attemptId: 'attempt-1',
      orderId: 'order-1',
      commissionPolicyId: 'svx_rw_3pct_gizmocean_v2',
      policyApproved: true,
      policyStatus: 'APPROVED',
      commissionRateBps: 300,
      commissionBaseKind: 'ITEM_SUBTOTAL',
      stockReserved: true,
      sellerBearsProviderFee: true,
      financialOperationsEnabled: false,
      paymentVerified: false,
      postingAuthorized: false,
      payoutAuthorized: false,
      amount: '130000',
      commissionBaseAmount: '125000'
    },

    sellerSubaccount: {
      source: 'RESTRICTED_POSTGRES_TENANT_OWNERSHIP',
      tenantId,
      provider: 'FLUTTERWAVE',
      status: 'PENDING_VERIFICATION',
      countryCode: 'RW',
      currency: 'RWF',
      providerSubaccountId: id,
      settlementFingerprint: createHmac('sha256', secret)
        .update(JSON.stringify(['TEST_BANK', 'TEST_ACCOUNT']))
        .digest('hex'),
      splitCheckoutEnabled: false,
      payoutEnabled: false,
      financialOperationsEnabled: false
    }
  };

  const response = {
    status: 'success',
    data: [{
      subaccount_id: id,
      country: 'RW',
      account_bank: 'TEST_BANK',
      account_number: 'TEST_ACCOUNT',
      business_name: 'Fixture'
    }],
    meta: {
      page_info: {
        total_pages: 1,
        current_page: 1
      }
    }
  };

  let calls = 0;

  return {
    env,
    snapshot,
    response,

    get calls() {
      return calls;
    },

    run() {
      return planM6SandboxSplit({
        env,
        readTrustedSnapshot: async () => snapshot,

        fetchImpl: async (url, opts) => {
          calls++;
          assert.equal(opts.method, 'GET');

          return {
            ok: true,
            status: 200,
            json: async () => response
          };
        }
      });
    }
  };
}

test('exact split excluding delivery without authorization', async () => {
  const f = fixture();
  const result = await f.run();

  assert.equal(result.platformCommission, '3750');
  assert.equal(result.sellerBeforeProviderFee, '126250');
  assert.equal(result.providerCheckoutAuthorized, false);
  assert.equal(result.providerBusinessIdentityVerified, false);
  assert.equal(f.calls, 1);
});

const denied = [
  ['production', f => f.env.NODE_ENV = 'production'],
  ['live', f => f.env.FLUTTERWAVE_LIVE_ENABLED = 'true'],
  ['wrong database', f => f.env.DATABASE_URL =
    'postgresql://localhost/storvex_local'],
  ['wrong tenant', f => f.snapshot.custody.tenantId = 'other'],
  ['wrong seller', f => f.snapshot.sellerSubaccount.providerSubaccountId =
    'RS_other'],
  ['posting role', f => f.snapshot.canPostFinancials = true],
  ['wrong rate', f => f.snapshot.custody.commissionRateBps = 500],
  ['missing fee policy', f => f.snapshot.custody.sellerBearsProviderFee = false],
  ['no stock', f => f.snapshot.custody.stockReserved = false],
  ['fractional amount', f => f.snapshot.custody.amount = '130000.1'],
  ['destination mismatch', f => f.response.data[0].account_number = 'OTHER']
];

for (const [name, mutate] of denied) {
  test('denies ' + name, async () => {
    const f = fixture();
    mutate(f);
    await assert.rejects(f.run());
  });
}
