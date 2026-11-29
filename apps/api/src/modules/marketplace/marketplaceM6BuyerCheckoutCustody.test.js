'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {reserveM6IsolatedCustody,deriveIds}=require('./marketplaceM6BuyerCheckoutCustody');
const env={NODE_ENV:'test',STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED:'true',FLUTTERWAVE_LIVE_ENABLED:'false',STORVEX_M6_LIVE_PILOT_ENABLED:'false',STORVEX_M6_REFERENCE_HMAC_KEY:'a'.repeat(48)};
const input={buyerId:'buyer_123',sessionHandle:'session_123456789',orderId:'order_123',idempotencyKey:'request_123456789'};
function fixture({readerOverride,receiptOverride,roleOverride}={}){
 let calls=0, committed=false;
 const ids=deriveIds(env.STORVEX_M6_REFERENCE_HMAC_KEY,input);
 const receipt={source:'RESTRICTED_POSTGRES_LIVE_CHECKOUT_WRITER',tenantId:'m6_isolated_tenant',...ids,buyerId:input.buyerId,orderId:input.orderId,amount:'125000',currency:'RWF',commissionRateBps:300,stockReserved:true,idempotencyReserved:true,committed:false,checkoutAuthorized:false,providerCheckoutAuthorized:false,postingAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false,...receiptOverride};
 const reader={source:'RESTRICTED_POSTGRES_COMMITTED_CUSTODY',tenantId:receipt.tenantId,...ids,orderId:input.orderId,amount:'125000',currency:'RWF',countryCode:'RW',commissionRateBps:300,commissionBaseKind:'ITEM_SUBTOTAL',policyApproved:true,stockReserved:true,idempotencyReserved:true,sellerBearsProviderFee:true,payoutAuthorized:false,financialReleaseAuthorized:false,...readerOverride};
 const writerDb={$transaction:async fn=>{calls++;const value=await fn({$executeRaw:async()=>1,$queryRaw:async strings=>String(strings[0]).includes('current_user AS role')?[{role:'storvex_marketplace_m6_live_checkout_writer',superuser:false,bypassrls:false,canlogin:false,can_execute:true,direct_payment_write:false,direct_ledger_write:false,...roleOverride}]:[{receipt}]});committed=true;return value;}};
 const loadCommitted=async reference=>{assert.equal(committed,true);assert.equal(reference,ids.reference);return reader;};
 return {writerDb,loadCommitted,calls:()=>calls,ids};
}
test('commits then checks independent reader, no provider or posting authority',async()=>{const f=fixture();const result=await reserveM6IsolatedCustody({env,...input,...f});assert.equal(f.calls(),1);assert.equal(result.reference,f.ids.reference);assert.equal(result.status,'CUSTODY_COMMITTED_REVIEW_ONLY');assert.equal(result.checkoutAuthorized,false);assert.equal(result.postingAuthorized,false);});
test('deterministic IDs for retry; different orders produce different references',()=>{const a=deriveIds(env.STORVEX_M6_REFERENCE_HMAC_KEY,input);assert.deepEqual(a,deriveIds(env.STORVEX_M6_REFERENCE_HMAC_KEY,input));assert.notEqual(a.reference,deriveIds(env.STORVEX_M6_REFERENCE_HMAC_KEY,{...input,orderId:'other_order'}).reference);});
test('disabled in production before DB call',async()=>{const f=fixture();await assert.rejects(reserveM6IsolatedCustody({env:{...env,NODE_ENV:'production'},...input,...f}),/M6_CUSTODY_BRIDGE_DISABLED/);assert.equal(f.calls(),0);});
test('disabled if live pilot enabled',async()=>{const f=fixture();await assert.rejects(reserveM6IsolatedCustody({env:{...env,STORVEX_M6_LIVE_PILOT_ENABLED:'true'},...input,...f}),/M6_CUSTODY_BRIDGE_DISABLED/);assert.equal(f.calls(),0);});
test('refuses invalid buyer and session before DB transaction',async()=>{const f=fixture();await assert.rejects(reserveM6IsolatedCustody({env,...input,sessionHandle:'short',...f}),/M6_CUSTODY_BRIDGE_DENIED/);assert.equal(f.calls(),0);});
test('rejects elevated role proof',async()=>{const f=fixture({roleOverride:{bypassrls:true}});await assert.rejects(reserveM6IsolatedCustody({env,...input,...f}),/M6_CUSTODY_WRITER_ROLE_DENIED/);});
test('rejects uncommitted or privileged writer response',async()=>{const f=fixture({receiptOverride:{checkoutAuthorized:true}});await assert.rejects(reserveM6IsolatedCustody({env,...input,...f}),/M6_CUSTODY_WRITER_RECEIPT_DENIED/);});
test('rejects mismatch after commit, never returns checkout authorization',async()=>{const f=fixture({readerOverride:{amount:'999'}});await assert.rejects(reserveM6IsolatedCustody({env,...input,...f}),/M6_CUSTODY_POST_COMMIT_DENIED/);});
test('rejects missing committed reader evidence',async()=>{const f=fixture({readerOverride:{stockReserved:false}});await assert.rejects(reserveM6IsolatedCustody({env,...input,...f}),/M6_CUSTODY_POST_COMMIT_DENIED/);});
