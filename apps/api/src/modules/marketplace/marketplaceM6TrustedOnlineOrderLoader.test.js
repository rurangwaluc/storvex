'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createTrustedOnlineOrderLoader}=require('./marketplaceM6TrustedOnlineOrderLoader');
const ID='11111111-1111-4111-8111-111111111111';
const BUYER='22222222-2222-4222-8222-222222222222';
function db({buyer=BUYER}={}){
 const seen={};
 const tx={marketplaceRequest:{findUnique:async args=>{
  seen.order=args;return {id:ID,tenantId:ID,marketplaceCustomerId:buyer,
   items:[{id:ID,productId:ID,quantity:1,product:{tenantId:ID}}]};}},
 marketplaceRequestReservation:{findMany:async args=>{seen.reservations=args;return [{tenantId:ID,requestId:ID,requestItemId:ID,productId:ID,branchId:ID,quantity:1,releasedAt:null,completedAt:null}];}}};
 return {seen,prisma:{$transaction:async (cb,opts)=>{seen.opts=opts;return cb(tx);}}};
}
const env={NODE_ENV:'test',STORVEX_M6_ONLINE_LOADER_REVIEW_ENABLED:'true'};
test('default disabled before any DB call',()=>{let n=0;assert.throws(()=>createTrustedOnlineOrderLoader({env:{NODE_ENV:'test'},prisma:{$transaction(){n++;}}}),/M6_ONLINE_LOADER_DISABLED/);assert.equal(n,0)});
test('LIVE flags disable loader',()=>{assert.throws(()=>createTrustedOnlineOrderLoader({env:{...env,FLUTTERWAVE_LIVE_ENABLED:'true'},prisma:db().prisma}),/DISABLED/)});
test('untrusted caller IDs denied before DB access',async()=>{const d=db();await assert.rejects(createTrustedOnlineOrderLoader({env,prisma:d.prisma})({orderId:'wrong',buyerId:BUYER}),/IDENTITY_DENIED/);assert.equal(d.seen.opts,undefined)});
test('buyer/order ownership is enforced before reservation query',async()=>{const d=db({buyer:ID});await assert.rejects(createTrustedOnlineOrderLoader({env,prisma:d.prisma})({orderId:ID,buyerId:BUYER}),/OWNERSHIP_DENIED/);assert.equal(d.seen.reservations,undefined)});
test('Prisma data alone produces the snapshot and serializable read',async()=>{const d=db();const result=await createTrustedOnlineOrderLoader({env,prisma:d.prisma})({orderId:ID,buyerId:BUYER});assert.equal(result.items[0].productTenantId,ID);assert.equal(result.reservations.length,1);assert.equal(d.seen.reservations.where.tenantId,ID);assert.equal(d.seen.opts.isolationLevel,'Serializable')});
