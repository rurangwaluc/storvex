"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const {createProtectedMarketplacePaymentIntent:create}=require('../src/modules/marketplace/marketplaceOrderPaymentIntentProtectedCreate');
const owner={tenantId:'tenant-a',accountId:'account-a',membershipId:'membership-a'};
const body={tenantId:'tenant-a',requestId:'request-a',idempotencyKey:'key-a'};
const sessionToken='a'.repeat(64);
function fixture({role='OWNER',tenant='tenant-a',status='CONFIRMED',sqlError=false,reused=false}={}){
  let queries=0,read=0,writes=0;
  const tx={
    $queryRaw:async(strings,...values)=>{
      queries++;
      if(queries===1)return [{accountId:'account-a',membershipId:'membership-a',tenantId:tenant,sessionId:'session-a',accountStatus:'ACTIVE',emailVerifiedAt:new Date('2026-01-01'),isRevoked:false,expiresAt:new Date(Date.now()+600000),membershipStatus:'ACTIVE',role,tenantStatus:'ACTIVE'}];
      if(sqlError)throw Error('NO EXECUTE');
      assert.match(strings.join(''),/marketplaceCreateOrReusePaymentIntentDraft/);
      assert.equal(values[1],'tenant-a');assert.equal(values[2],'request-a');assert.equal(values[3],'key-a');assert.equal(values[4],'RW');assert.equal(values[5],'RWF');assert.equal(values[6],5200n);
      writes++;
      return [{intentId:reused?'already-present':values[0],created:!reused}];
    },
    marketplaceRequest:{findFirst:async()=>{read++;return{id:'request-a',tenantId:tenant,status,sellerCountryCode:'RW',currency:'RWF',subtotal:5000,deliveryFee:200,total:5200,fulfilmentMethod:'DELIVERY',paymentMethod:'MOMO_ON_DELIVERY'}}},
    marketplaceRequestItem:{findMany:async()=>[{id:'item-a',requestId:'request-a',productId:'product-a',quantity:2,unitPrice:2500,lineTotal:5000}]},
  };
  return {tx,stats:()=>({queries,read,writes})};
}
test('protected function receives server-calculated amount after owner lock',async()=>{const f=fixture();const r=await create({tx:f.tx,owner,sessionToken,body});assert.equal(r.outcome,'CREATED');assert.equal(r.amount,'5200');assert.equal(r.paymentVerified,false);assert.equal(r.providerCheckoutAuthorized,false);assert.deepEqual(f.stats(),{queries:2,read:1,writes:1});});
test('identical retry returns persisted identifier without new financial authority',async()=>{const f=fixture({reused:true});const r=await create({tx:f.tx,owner,sessionToken,body});assert.equal(r.outcome,'REUSED');assert.equal(r.intentId,'already-present');assert.equal(r.financialPostingAuthorized,false);});
test('cross-tenant request never accesses database',async()=>{const f=fixture();await assert.rejects(create({tx:f.tx,owner,sessionToken,body:{...body,tenantId:'tenant-b'}}));assert.equal(f.stats().queries,0);});
test('role demotion blocks protected function',async()=>{const f=fixture({role:'MANAGER'});await assert.rejects(create({tx:f.tx,owner,sessionToken,body}));assert.equal(f.stats().queries,1);});
test('inactive order blocks protected function',async()=>{const f=fixture({status:'REQUESTED'});await assert.rejects(create({tx:f.tx,owner,sessionToken,body}));assert.equal(f.stats().queries,1);});
test('client amount spoofing blocks even authorization inspection',async()=>{const f=fixture();await assert.rejects(create({tx:f.tx,owner,sessionToken,body:{...body,amount:1}}));assert.equal(f.stats().queries,0);});
test('missing EXECUTE permission fails closed',async()=>{const f=fixture({sqlError:true});await assert.rejects(create({tx:f.tx,owner,sessionToken,body}),{code:'BE05_PROTECTED_CREATE_DENIED'});});
test('no transaction denies without database reads',async()=>await assert.rejects(create({owner,sessionToken,body}),{code:'BE05_PROTECTED_CREATE_DENIED'}));
