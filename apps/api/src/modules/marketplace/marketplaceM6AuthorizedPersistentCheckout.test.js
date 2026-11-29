'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');

const {
  persistentTestCheckout,
  makeM6AuthorizedSandboxSplit
}=require('./marketplaceBuyerProviderPersistentCheckout');

function fixture() {
  const tenantId='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';
  const policy='svx_rw_3pct_gizmocean_v2';
  const db='storvex_m6_genuine_test_20261125_273de3';

  const env={
    NODE_ENV:'development',
    DATABASE_URL:'postgresql://localhost/'+db,
    STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL:
      'postgresql://restricted@localhost/'+db,
    STORVEX_M6_SANDBOX_PLAN_ENABLED:'true',
    STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED:'true',
    STORVEX_MARKETPLACE_FLW_SANDBOX:'true',
    STORVEX_MARKETPLACE_FLW_TEST_SECRET:'FLWSECK_TEST-fixture',
    FLUTTERWAVE_LIVE_ENABLED:'false',
    STORVEX_MARKETPLACE_FLW_LIVE_ENABLED:'false',
    STORVEX_M6_LIVE_PILOT_ENABLED:'false'
  };

  const custody={
    authority:'RESTRICTED_POSTGRES_BUYER_CHECKOUT',
    checkoutAuthorized:true,
    durable:true,
    status:'PENDING',
    intentStatus:'PROCESSING',
    provider:'FLUTTERWAVE',
    countryCode:'RW',
    currency:'RWF',
    collectionMode:'PLATFORM_COLLECTED',
    buyerId:'buyer_fixture',
    orderId:'order_fixture',
    intentId:'svx_int_fixture1234',
    attemptId:'svx_att_fixture1234',
    reference:'svx_test_'+'a'.repeat(56),
    tenantId,
    amount:'130000',
    commissionBaseAmount:'125000',
    commissionPolicyId:policy,
    commissionRateBps:300,
    commissionBaseKind:'ITEM_SUBTOTAL',
    policyApproved:true,
    policyStatus:'APPROVED',
    policySnapshotApproved:true,
    sellerBearsProviderFee:false,
    stockReserved:true,
    sessionRevalidatedUnderLock:true,
    financialOperationsEnabled:false,
    paymentVerified:false,
    postingAuthorized:false,
    payoutAuthorized:false,
    split:null,
    subaccounts:null,
    customer:{email:'buyer@example.com'}
  };

  const authority={
    ...custody,
    source:'RESTRICTED_POSTGRES_M6_SANDBOX_AUTHORITY',
    environment:'TEST',
    authorityId:'authority_fixture',
    sandboxCheckoutAuthorized:true,
    providerSubaccountId:'RS_575B26FBA80F3118EFBB09F280FC2DC8',
    expiresAt:new Date(Date.now()+60000).toISOString(),
    providerBusinessIdentityVerified:false,
    providerFeeTermsVerified:false,
    settlementVerified:false
  };

  const checkoutUrl=
    'https://checkout.flutterwave.com/v3/hosted/pay/test-fixture';

  const events=[];

  const store={
    async claim(key) {
      events.push('CLAIM');
      return {
        ...key,
        committed:true,
        firstClaim:true,
        state:'CLAIMED'
      };
    },

    async confirm(key) {
      events.push('CONFIRM');
      return {...key,committed:true,state:'READY'};
    },

    async quarantine() {
      events.push('QUARANTINE');
    }
  };

  const transport=async (url,options)=>{
    events.push('PROVIDER_POST');

    assert.equal(url,'https://api.flutterwave.com/v3/payments');
    assert.equal(options.method,'POST');

    const body=JSON.parse(options.body);

    assert.equal(body.amount,130000);
    assert.equal(body.currency,'RWF');
    assert.equal(body.tx_ref,custody.reference);

    assert.deepEqual(body.subaccounts,[{
      id:authority.providerSubaccountId,
      transaction_charge_type:'flat',
      transaction_charge:'3750'
    }]);

    return {
      ok:true,
      json:async()=>({
        status:'success',
        data:{link:checkoutUrl}
      })
    };
  };

  return {
    env,custody,authority,events,store,

    split(){
      return makeM6AuthorizedSandboxSplit({
        env,custody,authority
      });
    },

    run(){
      return persistentTestCheckout({
        env,custody,store,transport,
        sandboxAuthority:authority,
        redirectUrl:'https://storvex.rw/marketplace/payment/return'
      });
    }
  };
}

test('authorized TEST checkout uses exact 3 percent split',async()=>{
  const f=fixture();
  const result=await f.run();

  assert.equal(result.status,'PENDING');
  assert.equal(result.paymentVerified,false);

  assert.deepEqual(f.events,[
    'CLAIM','PROVIDER_POST','CONFIRM'
  ]);
});

test('existing READY checkout is reused without another POST',async()=>{
  const f=fixture();

  f.store.claim=async key=>({
    ...key,
    committed:true,
    state:'READY',
    checkoutUrl:
      'https://checkout.flutterwave.com/v3/hosted/pay/existing'
  });

  const result=await f.run();

  assert.equal(result.reused,true);
  assert.deepEqual(f.events,[]);
});

const denied=[
  ['expired authority',f=>
    f.authority.expiresAt='2000-01-01T00:00:00Z'],
  ['wrong seller',f=>
    f.authority.providerSubaccountId='RS_wrong123456'],
  ['wrong amount',f=>f.authority.amount='1'],
  ['wrong reference',f=>f.authority.reference='wrong'],
  ['wrong commission',f=>f.authority.commissionRateBps=500],
  ['wrong database',f=>
    f.env.DATABASE_URL='postgresql://localhost/storvex_local'],
  ['production',f=>f.env.NODE_ENV='production'],
  ['LIVE activation',f=>f.env.FLUTTERWAVE_LIVE_ENABLED='true'],
  ['false fee verification',f=>
    f.authority.providerFeeTermsVerified=true],
  ['financial authority',f=>
    f.authority.financialOperationsEnabled=true],
  ['missing stock',f=>f.custody.stockReserved=false],
  ['unapproved policy',f=>f.custody.policyApproved=false],
  ['missing authority',f=>
    f.authority.sandboxCheckoutAuthorized=false]
];

for(const [name,change] of denied){
  test('rejects '+name+' before provider claim',async()=>{
    const f=fixture();
    change(f);
    await assert.rejects(f.run());
    assert.deepEqual(f.events,[]);
  });
}
