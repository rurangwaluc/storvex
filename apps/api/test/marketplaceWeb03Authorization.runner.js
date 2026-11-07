"use strict";
const assert=require('node:assert/strict');
const path=require('node:path');
const root=process.cwd();
const {PrismaClient}=require(path.join(root,'apps/api/node_modules/@prisma/client'));
const {readBuyerAuthorizedPaymentStatus:read}=require(path.join(root,'apps/api/src/modules/marketplace/marketplaceBuyerAuthorizedPaymentRead.js'));
const prisma=new PrismaClient();
const cases=[[1,'PENDING'],[2,'SUCCESS'],[3,'FAILED'],[4,'CANCELLED']];
(async()=>{
 const db=await prisma.$queryRaw`SELECT current_database() AS name,current_user AS role`;
 assert.equal(db[0]?.name,'storvex_web03_acceptance_disposable');
 assert.equal(db[0]?.role,process.env.STORVEX_WEB03_ROLE);
 console.log('PASS: Prisma restricted to disposable test database');
 const perms=await prisma.$queryRaw`
 SELECT has_table_privilege(current_user,'public."MarketplacePaymentIntent"','SELECT') AS intent,
 has_table_privilege(current_user,'public."MarketplaceVerifiedTransaction"','SELECT') AS verified,
 has_function_privilege(current_user,'public."marketplaceBuyerPaymentStatusByTrackingToken"(text)','EXECUTE') AS authorized`;
 assert.equal(perms[0].intent,false);
 assert.equal(perms[0].verified,false);
 assert.equal(perms[0].authorized,true);
 console.log('PASS: No direct financial table access; function EXECUTE only');

const access = await prisma.$queryRaw`
 SELECT
  has_table_privilege(current_user,'public."MarketplaceRequest"','SELECT') AS request_read,
  has_table_privilege(current_user,'public."MarketplaceRequestItem"','SELECT') AS item_read,
  has_table_privilege(current_user,'public."Branch"','SELECT') AS branch_read,
  has_table_privilege(current_user,'public."Sale"','SELECT') AS sale_read,
  has_table_privilege(current_user,'public."Tenant"','SELECT') AS tenant_read,
  has_table_privilege(current_user,'public."MarketplaceCustomer"','SELECT') AS customer_read,
  has_table_privilege(current_user,'public."Payment"','SELECT') AS other_payment_read
`;
for (const key of ['request_read','item_read','branch_read','sale_read'])
 assert.equal(access[0][key],true,key);
for (const key of ['tenant_read','customer_read','other_payment_read'])
 assert.equal(access[0][key],false,key);

const unexpected = await prisma.$queryRaw`
 SELECT COUNT(*)::integer AS n
 FROM pg_class c
 JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public'
  AND c.relkind IN ('r','p')
  AND has_table_privilege(current_user,c.oid,'SELECT')
  AND c.relname NOT IN (
   'MarketplaceRequest','MarketplaceRequestItem','Branch','Sale'
  )
`;
assert.equal(unexpected[0].n,0);
console.log('PASS: No unexpected application table access');

 for(const [n,expected] of cases){
  const token=String(n).padStart(2,'0').repeat(32);
  for(let refresh=0;refresh<2;refresh++){
   const result=await read(token,{db:prisma,enabled:true});
   assert.equal(result.status,expected,`Payment ${n}`);
   assert.equal(result.verified,expected==='SUCCESS');
   assert.deepEqual(Object.keys(result).sort(),['label','message','status','verified']);
  }
  console.log(`PASS: Prisma SQL function ${expected}, repeat reads`);
 }
 const unknown=await read('ff'.repeat(32),{db:prisma,enabled:true});
 assert.equal(unknown.status,'UNAVAILABLE');
 const disabled=await read('02'.repeat(32),{db:prisma,enabled:false});
 assert.equal(disabled.status,'UNAVAILABLE');
 console.log('PASS: Unknown token and disabled reads fail closed');
 // Caller cannot read or assert another tenant's payment, only a bearer tracking token.
 const forbidden=await prisma.$queryRaw`SELECT public."marketplaceBuyerPaymentStatusByTrackingToken"('05' || repeat('05',31)) AS status`;
 assert.equal(forbidden[0].status,'SUCCESS'); // valid tenant-B bearer token intentionally grants tenant-B's own tracking status
 console.log('PASS: Token-only authorization supports separate sellers without tenant input');
 let denied=false;
 try { await prisma.$queryRaw`SELECT count(*)::integer AS n FROM public."MarketplacePaymentIntent"`; }
 catch(e){ denied= e.code==='P2010' && (e.meta?.code==='42501' || /permission denied/i.test(String(e.message))); }
 assert.equal(denied,true,'Direct financial table SELECT must fail with permission denial');
 console.log('PASS: Direct financial table SELECT denied');
 const {getTrackedMarketplaceOrder}=require(path.join(root,'apps/api/src/modules/marketplace/marketplace.tracking.service.js'));
 for(const [n,expected] of cases){
  const order=await getTrackedMarketplaceOrder(String(n).padStart(2,'0').repeat(32));
  assert.ok(order);
  assert.equal(order.paymentStatus?.status,expected);
  assert.equal(JSON.stringify(order).includes('web03-provider-'),false);
  assert.equal(JSON.stringify(order).includes('web03-key-'),false);
  console.log(`PASS: Buyer tracking ${expected} private evidence excluded`);
 }
 assert.equal(await getTrackedMarketplaceOrder('ff'.repeat(32)),null);
 console.log('PASS: Unknown tracking token rejected');
})().catch(err=>{console.error('FAIL:',err.stack||err.message);process.exitCode=1;}).finally(async()=>{await prisma.$disconnect();});
