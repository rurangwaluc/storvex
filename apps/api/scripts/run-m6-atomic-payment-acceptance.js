"use strict";

const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

const env=process.env;

const DB="storvex_m6_genuine_test_20261125_273de3";
const ROLE="storvex_marketplace_financial_executor";

const TENANT="27f6b58b-6b89-4aa4-a68e-fa7b21bec8de";
const REQUEST="b3ea7b66-bcb2-4d49-a868-a077e4ea1f16";
const POLICY="svx_rw_3pct_gizmocean_v2";

const REF=
 "svx_test_f87ff8d13a37d8001458b614b49ac2c37548d02c519e6bf4c3b8d525";

const ATTEMPT=
 "svx_att_f87ff8d13a37d8001458b614b49ac2c37548d02c519e6bf4c3b8d525";

const INTENT=
 "svx_int_f87ff8d13a37d8001458b614b49ac2c37548d02c519e6bf4c3b8d525";

const TX="10638752";

function requireCondition(ok,code){
 if(!ok)throw Error(code);
}

requireCondition(
 env.NODE_ENV==="development" &&
 env.STORVEX_MARKETPLACE_FLW_SANDBOX==="true" &&
 env.STORVEX_M6_ATOMIC_ACCEPTANCE_ENABLED==="true" &&
 env.FLUTTERWAVE_LIVE_ENABLED==="false" &&
 env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==="false" &&
 env.STORVEX_M6_LIVE_PILOT_ENABLED==="false" &&
 env.STORVEX_PRIVATE_FINALIZER_ENABLED==="false" &&
 env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED==="false",
 "M6_TEST_ONLY_BOUNDARY_DENIED"
);

const {Pool}=require("pg");

const DIR=path.resolve(
 __dirname,"../src/modules/marketplace"
);

function loadExport(name){

 const files=fs.readdirSync(DIR).filter(
  f=>f.endsWith(".js") &&
     !/\.(test|spec)\.js$/.test(f)
 );

 const matches=files.filter(f=>{
  const source=fs.readFileSync(
   path.join(DIR,f),"utf8"
  );

  return source.includes("function "+name+"(");
 });

 requireCondition(
  matches.length===1,
  "M6_EXISTING_IMPLEMENTATION_NOT_UNIQUE"
 );

 const result=require(
  path.join(DIR,matches[0])
 )[name];

 requireCondition(
  typeof result==="function",
  "M6_EXISTING_EXPORT_MISSING"
 );

 console.log("PASS: Existing implementation reused:",matches[0]);

 return result;
}

const {readVerifiedTestCharge}=require(
 path.join(DIR,"marketplaceBuyerFlutterwaveTestVerifiedRead.js")
);

const {createPhase04VerifiedEvidenceWriter}=require(
 path.join(DIR,"marketplacePhase04VerifiedEvidenceWriter.js")
);

const createAtomicAdapter=loadExport(
 "createM3AtomicPaidPostingAdapter"
);

const writer=createPhase04VerifiedEvidenceWriter({
 enabled:true
});

const post=createAtomicAdapter({
 enabled:true
});

const pool=new Pool({
 host:"/var/run/postgresql",
 port:5432,
 database:DB,
 user:ROLE,
 max:1,
 connectionTimeoutMillis:5000,
 application_name:"storvex-m6-atomic-acceptance"
});

async function roleProof(client){

 const result=await client.query(`
  SELECT
   current_database() AS database,
   current_user AS role,
   session_user AS session_role,
   r.rolsuper,
   r.rolbypassrls,
   r.rolcreaterole,
   r.rolcreatedb,
   r.rolreplication,
   has_table_privilege(
    current_user,
    'public."MarketplaceLedgerEvent"',
    'INSERT'
   ) AS event_insert,
   has_table_privilege(
    current_user,
    'public."MarketplaceLedgerEntry"',
    'INSERT'
   ) AS entry_insert
  FROM pg_catalog.pg_roles r
  WHERE r.rolname=current_user
 `);

 assert.equal(result.rows.length,1);

 const r=result.rows[0];

 assert.equal(r.database,DB);
 assert.equal(r.role,ROLE);
 assert.equal(r.session_role,ROLE);

 for(const key of [
  "rolsuper",
  "rolbypassrls",
  "rolcreaterole",
  "rolcreatedb",
  "rolreplication",
  "event_insert",
  "entry_insert"
 ]){
  assert.equal(r[key],false);
 }
}

async function loadExpected(client){

 const result=await client.query(`
  SELECT
   a."tenantId" AS "tenantId",
   a.id AS "attemptId",
   i.id AS "intentId",
   i."requestId" AS "requestId",
   a."checkoutReference" AS reference,
   a."providerTransactionId" AS "boundTransactionId",
   a.provider,
   a.currency,
   i."countryCode" AS "countryCode",
   a.amount::text AS amount,
   i.amount::text AS "intentAmount",
   a.status AS "attemptStatus",
   i.status AS "intentStatus",
   i."commissionPolicyId" AS "commissionPolicyId",
   i."commissionBaseAmount"::text AS "commissionBaseAmount",
   i."commissionRateBps" AS "commissionRateBps",
   i."commissionBaseKind" AS "commissionBaseKind",
   f.id AS "feePolicyId",
   f."feeBearer" AS "feeBearer",
   public."marketplaceM6ReadReservedPaymentStock"(
    a."tenantId",i."requestId"
   ) AS "stockReserved"
  FROM public."MarketplacePaymentAttempt" a
  JOIN public."MarketplacePaymentIntent" i
   ON i.id=a."intentId"
   AND i."tenantId"=a."tenantId"
  JOIN public."MarketplaceWeb05SellerFeePolicy" f
   ON f."commissionPolicyId"=i."commissionPolicyId"
   AND f."tenantId"=i."tenantId"
  WHERE a."tenantId"=$1
   AND a.id=$2
   AND i.id=$3
   AND a."checkoutReference"=$4
   AND i."requestId"=$5
   AND i."commissionPolicyId"=$6
   AND i."commissionApprovedAt" IS NOT NULL
   AND f.provider='FLUTTERWAVE'
   AND f."countryCode"='RW'
   AND f.currency='RWF'
   AND f."commissionRateBps"=300
   AND f."feeBearer"='SELLER'
   AND f."feeMeasurement"='VERIFIED_PROVIDER_ACTUAL'
   AND f."approvalStatus"='APPROVED'
   AND f."approvedAt" IS NOT NULL
   AND f."approvedByPlatformUserId" IS NOT NULL
 `,[TENANT,ATTEMPT,INTENT,REF,REQUEST,POLICY]);

 assert.equal(result.rows.length,1);

 const c=result.rows[0];

 assert.equal(c.provider,"FLUTTERWAVE");
 assert.equal(c.currency,"RWF");
 assert.equal(c.countryCode,"RW");
 assert.equal(c.amount,"125000");
 assert.equal(c.intentAmount,c.amount);
 assert.equal(c.commissionBaseAmount,"125000");
 assert.equal(c.commissionRateBps,300);
 assert.equal(c.commissionBaseKind,"ITEM_SUBTOTAL");
 assert.equal(c.feeBearer,"SELLER");
 assert.equal(c.stockReserved,true);

 assert.equal(c.attemptStatus,"PENDING");
 assert.equal(c.intentStatus,"PROCESSING");

 requireCondition(
  c.boundTransactionId===null ||
  c.boundTransactionId===TX,
  "M6_TRANSACTION_ID_CONFLICT"
 );

 return Object.freeze({
  ...c,
  source:"RESTRICTED_POSTGRES_COMMITTED_CUSTODY",
  transactionId:TX,
  approvedFeeBearer:"SELLER",
  policyApproved:true,
  providerFeeVerified:false,
  postingAuthorized:false,
  payoutAuthorized:false
 });
}

async function ensureUnposted(client){

 const result=await client.query(`
  SELECT
   a.status AS attempt_status,
   i.status AS intent_status,
   a."providerTransactionId" AS provider_id,
   (
    SELECT count(*)::integer
    FROM public."MarketplaceVerifiedTransaction" v
    WHERE v."tenantId"=$1
     AND v."attemptId"=$2
   ) AS verified_count
  FROM public."MarketplacePaymentAttempt" a
  JOIN public."MarketplacePaymentIntent" i
   ON i.id=a."intentId"
   AND i."tenantId"=a."tenantId"
  WHERE a."tenantId"=$1
   AND a.id=$2
   AND i.id=$3
 `,[TENANT,ATTEMPT,INTENT]);

 assert.equal(result.rows.length,1);

 const r=result.rows[0];

 assert.equal(r.attempt_status,"PENDING");
 assert.equal(r.intent_status,"PROCESSING");
 assert.equal(r.provider_id,null);
 assert.equal(r.verified_count,0);
}

async function execute(client,commit){

 await client.query(
  "BEGIN ISOLATION LEVEL SERIALIZABLE"
 );

 try{

  await client.query("SET LOCAL lock_timeout='5s'");
  await client.query("SET LOCAL statement_timeout='20s'");

  await roleProof(client);
  await ensureUnposted(client);

  const expected=await loadExpected(client);

  console.log("PASS: Restricted transaction custody");
  console.log("PASS: Actual reserved stock inside transaction");

  const evidence=await readVerifiedTestCharge({
   expected,
   env
  });

  assert.equal(evidence.providerPaymentVerified,true);
  assert.equal(evidence.providerFeeVerified,true);
  assert.equal(evidence.providerTransactionId,TX);
  assert.equal(evidence.reference,REF);
  assert.equal(evidence.amount,expected.amount);
  assert.equal(evidence.currency,"RWF");
  assert.equal(evidence.providerFeeAmount,"4750");
  assert.equal(evidence.providerSettlementAmount,"120250");

  const base=BigInt(expected.commissionBaseAmount);

  const commission=(base*300n+5000n)/10000n;

  const seller=
   BigInt(evidence.providerSettlementAmount)-commission;

  assert.equal(commission,3750n);
  assert.equal(seller,116500n);

  const request=Object.freeze({
   tenantId:TENANT,
   intentId:INTENT,
   attemptId:ATTEMPT,
   commissionPolicyId:POLICY,
   commissionRateBps:300,
   providerTransactionId:TX,
   reference:REF,
   amount:expected.amount,
   currency:"RWF",
   providerFeeAmount:evidence.providerFeeAmount,
   providerSettlementAmount:evidence.providerSettlementAmount,
   commissionAmount:commission.toString(),
   sellerPayable:seller.toString(),
   evidenceSource:evidence.evidenceSource,
   providerPayloadSha256:evidence.providerPayloadSha256,
   providerVerifiedAt:evidence.providerVerifiedAt,
   financialReleaseAuthorized:false,
   payoutAuthorized:false
  });

  const current=await loadExpected(client);

  assert.deepEqual(current,expected);

  console.log("PASS: Fresh authenticated provider verification");

  const written=await writer({
   client,
   request
  });

  assert.equal(written.persisted,true);
  assert.equal(written.custodyPersisted,true);
  assert.equal(written.providerAuthenticated,true);
  assert.equal(written.payoutAuthorized,false);

  console.log("PASS: Verified transaction and receipt custody staged");

  const posted=await post({
   client,
   request
  });

  assert.equal(posted.disposition,"NEW");
  assert.equal(posted.paymentIntentStatus,"PAID");
  assert.equal(posted.evidencePersisted,true);
  assert.equal(posted.ledgerPosted,true);
  assert.equal(posted.journalBalanced,true);
  assert.equal(posted.journalLines,3);
  assert.equal(posted.payoutAuthorized,false);
  assert.equal(posted.financialReleaseAuthorized,false);

  console.log("PASS: Existing atomic financial finalizer");

  if(commit){

   await client.query("COMMIT");

   console.log("PASS: Durable PostgreSQL COMMIT");

  }else{

   await client.query("ROLLBACK");

   console.log("PASS: Deliberate financial rollback");

  }

  return {
   committed:commit,
   providerTransactionId:TX,
   providerPayloadSha256:evidence.providerPayloadSha256,
   providerVerifiedAt:evidence.providerVerifiedAt,
   amount:expected.amount,
   providerFeeAmount:evidence.providerFeeAmount,
   providerSettlementAmount:evidence.providerSettlementAmount,
   commissionAmount:commission.toString(),
   sellerPayable:seller.toString(),
   ...posted
  };

 }catch(e){

  try{
   await client.query("ROLLBACK");
  }catch{}

  throw e;
 }
}

async function main(){

 let client;

 try{

  client=await pool.connect();

  await roleProof(client);

  console.log("PASS: Physical restricted financial executor");

  console.log("\n=== ATOMIC ROLLBACK ACCEPTANCE ===");

  await execute(client,false);

  await ensureUnposted(client);

  console.log("PASS: Attempt, intent and verified evidence rolled back");

  console.log("\n=== ATOMIC FINANCIAL COMMIT ===");

  const result=await execute(client,true);

  const target=path.join(
   env.OUT,"financial-commit.private.json"
  );

  fs.writeFileSync(
   target,
   JSON.stringify(result,null,2)+"\n",
   {mode:0o600,flag:"wx"}
  );

  console.log(JSON.stringify(result,null,2));

 }finally{

  client?.release();

  await pool.end();
 }
}

main().catch(e=>{

 const msg=String(e.message||"");

 const safe=msg.match(
  /(?:SVX_|M6_|M3_|WEB05_|BE08_)[A-Z0-9_]+/
 );

 console.error("BLOCKED:",{
  code:e.code||"UNKNOWN",
  reason:safe?.[0]||e.name
 });

 console.error(
  "Check committed database state before retrying."
 );

 process.exitCode=1;
});
