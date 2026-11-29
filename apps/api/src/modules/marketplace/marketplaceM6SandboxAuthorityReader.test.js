'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  readM6SandboxAuthority
} = require('./marketplaceBuyerCheckoutRuntime');

function fixture() {
  const env = {
    NODE_ENV:'development',
    STORVEX_M6_SANDBOX_PLAN_ENABLED:'true',
    STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED:'true',
    STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
    FLUTTERWAVE_LIVE_ENABLED:'false',
    STORVEX_MARKETPLACE_FLW_LIVE_ENABLED:'false',
    STORVEX_M6_LIVE_PILOT_ENABLED:'false'
  };

  const custody = {
    authority:'RESTRICTED_POSTGRES_BUYER_CHECKOUT',
    attemptId:'svx_att_'+'a'.repeat(56),
    reference:'svx_test_'+'b'.repeat(56),
    tenantId:'tenant_fixture',
    orderId:'order_fixture',
    amount:'130000',
    commissionPolicyId:'policy_fixture',
    commissionBaseAmount:'125000',
    status:'PENDING',
    stockReserved:true,
    policySnapshotApproved:true,
    paymentVerified:false,
    postingAuthorized:false,
    payoutAuthorized:false,
    financialOperationsEnabled:false
  };

  const authority = {
    ...custody,
    source:'RESTRICTED_POSTGRES_M6_SANDBOX_AUTHORITY',
    environment:'TEST',
    authorityId:'test_authority_fixture',
    currency:'RWF',
    commissionRateBps:300,
    commissionBaseKind:'ITEM_SUBTOTAL',
    providerSubaccountId:'RS_FIXTURE123456',
    expiresAt:new Date(Date.now()+60000).toISOString(),
    sandboxCheckoutAuthorized:true,
    providerBusinessIdentityVerified:false,
    providerFeeTermsVerified:false,
    settlementVerified:false
  };

  let calls=0;

  return {
    env,custody,authority,

    get calls(){return calls},

    run(){
      return readM6SandboxAuthority({
        env,custody,
        execute:async (db,{sql,params})=>{
          calls++;

          assert.equal(db.canPostFinancials,false);
          assert.equal(db.canTransfer,false);

          assert.equal(sql,
            'SELECT public."marketplaceM6ReadSandboxSellerAuthority"($1,$2) AS authority');

          assert.deepEqual(params,[
            custody.attemptId,custody.reference
          ]);

          return [{authority}];
        }
      });
    }
  };
}

test('accepts matching restricted TEST authority',async()=>{
  const f=fixture();
  const result=await f.run();

  assert.equal(result.sandboxCheckoutAuthorized,true);
  assert.equal(result.providerBusinessIdentityVerified,false);
  assert.equal(result.providerFeeTermsVerified,false);
  assert.equal(result.settlementVerified,false);
  assert.equal(f.calls,1);
});

const negative=[
  ['expired authority',f=>
    f.authority.expiresAt='2000-01-01T00:00:00Z'],
  ['wrong tenant',f=>f.authority.tenantId='other'],
  ['wrong order',f=>f.authority.orderId='other'],
  ['wrong attempt',f=>f.authority.attemptId='other'],
  ['wrong reference',f=>f.authority.reference='other'],
  ['wrong amount',f=>f.authority.amount='1'],
  ['wrong commission base',f=>
    f.authority.commissionBaseAmount='130000'],
  ['wrong commission rate',f=>
    f.authority.commissionRateBps=500],
  ['wrong policy',f=>
    f.authority.commissionPolicyId='other'],
  ['production mode',f=>f.env.NODE_ENV='production'],
  ['LIVE flag',f=>
    f.env.STORVEX_M6_LIVE_PILOT_ENABLED='true'],
  ['missing stock custody',f=>f.custody.stockReserved=false],
  ['false production verification',f=>
    f.authority.providerBusinessIdentityVerified=true],
  ['false fee verification',f=>
    f.authority.providerFeeTermsVerified=true],
  ['payout authority',f=>f.authority.payoutAuthorized=true],
  ['disabled TEST authorization',f=>
    f.authority.sandboxCheckoutAuthorized=false]
];

for(const [name,change] of negative){
  test('rejects '+name,async()=>{
    const f=fixture();
    change(f);
    await assert.rejects(f.run());
  });
}
