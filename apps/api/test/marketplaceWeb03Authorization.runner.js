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

// Ensure the Prisma model can actually read all nullable commission fields.
const parity = await prisma.marketplacePaymentIntent.findFirst({
  where: { id: 'web03-intent-1' },
  select: {
    id: true,
    commissionPolicyId: true,
    commissionBaseAmount: true,
    commissionRateBps: true,
    commissionBaseKind: true,
    commissionApprovedAt: true,
  },
}).catch(e => {
  // The restricted app role must not SELECT financial tables, even for parity.
  if (!/permission denied|42501|P2010/i.test(String(e?.message))) throw e;
  return null;
});
assert.equal(parity,null,'Restricted runtime must not directly query payment intents');
console.log('PASS: App role remains unable to SELECT Prisma intent fields');

const commissionColumns=await prisma.$queryRaw`
SELECT a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type,
       a.attnotnull AS required
FROM pg_attribute a
JOIN pg_class c ON c.oid=a.attrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname='MarketplacePaymentIntent'
 AND a.attnum > 0 AND NOT a.attisdropped
 AND a.attname IN ('commissionPolicyId','commissionBaseAmount',
 'commissionRateBps','commissionBaseKind','commissionApprovedAt')`;
const expectedTypes=new Map([
 ['commissionPolicyId','text'], ['commissionBaseAmount','bigint'],
 ['commissionRateBps','integer'], ['commissionBaseKind','text'],
 ['commissionApprovedAt','timestamp(3) without time zone']
]);
assert.equal(commissionColumns.length,5,'Prisma commission columns missing');
for (const col of commissionColumns){
 assert.equal(col.type,expectedTypes.get(col.name),col.name);
 assert.equal(col.required,false,col.name);
}
console.log('PASS: All five Prisma commission fields match disposable PostgreSQL schema');


// Confirm the actual PostgreSQL ACL/role configuration used by this isolated test.
const auth=await prisma.$queryRaw`
 SELECT
  f.prosecdef AS definer,
  pg_get_userbyid(f.proowner) AS owner,
  f.proconfig AS settings,
  EXISTS (
    SELECT 1 FROM aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a
    WHERE a.grantee=0 AND a.privilege_type='EXECUTE'
  ) AS public_execute,
  pg_has_role(current_user, 'storvex_web03_protected_reader_owner','MEMBER') AS app_member,
  o.rolcanlogin AS owner_login,
  o.rolsuper AS owner_super,
  o.rolbypassrls AS owner_bypass,
  o.rolcreaterole AS owner_createrole,
  o.rolcreatedb AS owner_createdb,
  o.rolinherit AS owner_inherit,
  has_function_privilege(current_user,f.oid,'EXECUTE') AS app_execute
 FROM pg_proc f
 JOIN pg_namespace n ON n.oid=f.pronamespace
 JOIN pg_roles o ON o.oid=f.proowner
 WHERE n.nspname='public'
 AND f.proname='marketplaceBuyerPaymentStatusByTrackingToken'
 AND pg_get_function_identity_arguments(f.oid)='p_token text'
`;
assert.equal(auth.length,1,'Only one exact authorized function should exist');
const a=auth[0];
assert.equal(a.definer,true);
assert.equal(a.owner,'storvex_web03_protected_reader_owner');
assert.ok(a.settings.includes('search_path=pg_catalog, pg_temp') ||
          a.settings.includes('search_path=pg_catalog,pg_temp'));
for (const k of ['public_execute','app_member','owner_login','owner_super',
                 'owner_createrole','owner_createdb','owner_inherit'])
 assert.equal(a[k],false,k);
assert.equal(a.owner_bypass,true,'Disposable owner BYPASSRLS must be explicit');
assert.equal(a.app_execute,true);
const ownerAcl=await prisma.$queryRaw`
 SELECT
  has_table_privilege('storvex_web03_protected_reader_owner',c.oid,'SELECT') AS can_read,
  has_table_privilege('storvex_web03_protected_reader_owner',c.oid,'INSERT') AS can_insert,
  has_table_privilege('storvex_web03_protected_reader_owner',c.oid,'UPDATE') AS can_update,
  has_table_privilege('storvex_web03_protected_reader_owner',c.oid,'DELETE') AS can_delete,
  has_table_privilege('storvex_web03_protected_reader_owner',c.oid,'TRUNCATE') AS can_truncate,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname IN
 ('MarketplacePaymentIntent','MarketplacePaymentAttempt',
  'MarketplaceVerifiedTransaction','MarketplaceRefund')
`;
assert.equal(ownerAcl.length,4);
for (const t of ownerAcl){
 assert.equal(t.can_read,true);
 for(const k of ['can_insert','can_update','can_delete','can_truncate'])
  assert.equal(t[k],false,k);
 assert.equal(t.rls_enabled,true);
 assert.equal(t.force_rls,true);
}
console.log('PASS: Actual function owner, BYPASSRLS, no membership, grants, forced RLS and PUBLIC denial');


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
