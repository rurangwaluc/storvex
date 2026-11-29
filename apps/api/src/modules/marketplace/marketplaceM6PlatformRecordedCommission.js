
"use strict";

const { PrismaClient } = require("@prisma/client");

const {
  getPlatformJwtMigrationState
} = require("../platform/platformJwtMigrationState");

const ROLE="storvex_m6_platform_commission_read";
const DB="/storvex_m6_genuine_test_20261125_273de3";

let client;

function enabled(env=process.env) {
  return env.NODE_ENV==="development" &&
    env.STORVEX_MARKETPLACE_FLW_SANDBOX==="true" &&
    env.STORVEX_M6_PLATFORM_COMMISSION_READ_ENABLED==="true" &&
    env.FLUTTERWAVE_LIVE_ENABLED==="false" &&
    env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==="false" &&
    env.STORVEX_M6_LIVE_PILOT_ENABLED==="false";
}

function amount(x) {
  if(typeof x!=="string" ||
     !/^(0|[1-9][0-9]{0,18})$/.test(x)) return null;

  const n=BigInt(x);
  return n<=9223372036854775807n?n:null;
}

function validate(input) {
  if(!input ||
     input.currency!=="RWF" ||
     input.environment!=="TEST" ||
     input.financialReleaseAuthorized!==false ||
     input.payoutAuthorized!==false ||
     typeof input.truncated!=="boolean" ||
     !Array.isArray(input.records) ||
     input.records.length>100)
    throw new Error("INVALID_RECORDS");

  let gross=0n;
  let commission=0n;
  const seen=new Set();

  const records=input.records.map(row=>{
    if(!row ||
       typeof row.orderId!=="string" ||
       typeof row.tenantId!=="string" ||
       row.commissionRateBps!==300 ||
       row.settlementStatus!=="PENDING" ||
       row.financialReleaseAuthorized!==false ||
       row.payoutAuthorized!==false)
      throw new Error("INVALID_RECORD");

    const key=row.tenantId+":"+row.orderId;
    if(seen.has(key))throw new Error("DUPLICATE_RECORD");
    seen.add(key);

    const g=amount(row.gross);
    const c=amount(row.commission);
    const f=amount(row.providerFeeAmount);
    const r=amount(row.processorReceivable);
    const s=amount(row.sellerPayable);

    if([g,c,f,r,s].some(x=>x===null) ||
       g===0n || g!==f+r || r!==c+s)
      throw new Error("INVALID_ALLOCATION");

    gross+=g;
    commission+=c;

    return {
      orderId:row.orderId,
      tenantId:row.tenantId,
      gross:g.toString(),
      commission:c.toString(),
      settlementStatus:"PENDING"
    };
  });

  return {
    environment:"TEST",
    currency:"RWF",
    commissionRateBps:300,
    recordedCommission:commission.toString(),
    recordedCustomerPayments:gross.toString(),
    recordedTransactions:records.length,
    truncated:input.truncated,
    settlementStatus:"PENDING",
    financialReleaseAuthorized:false,
    payoutAuthorized:false,
    records
  };
}

async function getClient() {
  const raw=process.env.STORVEX_M6_PLATFORM_COMMISSION_DATABASE_URL;

  const restricted=new URL(raw);
  const primary=new URL(process.env.DATABASE_URL);

  if(restricted.username!==ROLE ||
     !restricted.password ||
     restricted.pathname!==DB ||
     primary.pathname!==DB ||
     restricted.hostname!==primary.hostname ||
     !["localhost","127.0.0.1"].includes(restricted.hostname) ||
     !["postgres:","postgresql:"].includes(restricted.protocol) ||
     (restricted.port||"5432")!==(primary.port||"5432") ||
     restricted.username===primary.username ||
     restricted.search ||
     restricted.hash)
    throw new Error("DATABASE_BOUNDARY");

  if(!client)
    client=new PrismaClient({datasources:{db:{url:raw}}});

  const rows=await client.$queryRaw`
    SELECT current_user AS role,
      current_database() AS db,
      r.rolsuper AS superuser,
      r.rolbypassrls AS bypass,
      r.rolcreaterole AS create_role,
      r.rolcreatedb AS create_db,
      has_any_column_privilege(
        current_user,'public."MarketplaceLedgerEntry"','SELECT'
      ) AS ledger_read,
      has_any_column_privilege(
        current_user,'public."MarketplaceLedgerEvent"','SELECT'
      ) AS event_read,
      has_function_privilege(
        current_user,
        'public."marketplaceM6ReadPlatformRecordedCommissions"()',
        'EXECUTE'
      ) AS allowed
    FROM pg_roles r WHERE r.rolname=current_user
  `;

  const row=rows?.[0];

  if(rows.length!==1 ||
     row.role!==ROLE ||
     "/"+row.db!==DB ||
     row.superuser ||
     row.bypass ||
     row.create_role ||
     row.create_db ||
     row.ledger_read ||
     row.event_read ||
     !row.allowed)
    throw new Error("RESTRICTED_ROLE_INVALID");

  return client;
}

async function readPlatformRecordedCommissions(req,res) {
  res.set("Cache-Control","no-store");

  if(!enabled())
    return res.status(503).json({
      code:"PLATFORM_RECORDED_COMMISSION_UNAVAILABLE"
    });

  const actor=req.platformUser;

  if(!actor ||
     actor.role!=="PLATFORM_OWNER" ||
     actor.isActive!==true)
    return res.status(403).json({
      code:"PLATFORM_OWNER_REQUIRED"
    });

  // Independently require the existing RS256 verifier.
  // A legacy HS256 credential is insufficient.
  try {
    const header=String(req.headers.authorization||"");
    const match=/^Bearer ([^\s]+)$/i.exec(header);
    const {verifier}=getPlatformJwtMigrationState();

    if(!match || !verifier)
      throw new Error("RS256_REQUIRED");

    const verified=verifier.verify(match[1]);

    if(!verified ||
       verified.credentialVersion!=="RS256" ||
       verified.platformUserId!==actor.id)
      throw new Error("RS256_REQUIRED");
  } catch {
    return res.status(403).json({
      code:"PLATFORM_RS256_SESSION_REQUIRED"
    });
  }

  try {
    const connection=await getClient();
    const rows=await connection.$queryRaw`
      SELECT public."marketplaceM6ReadPlatformRecordedCommissions"()
        AS evidence
    `;

    if(rows.length!==1)
      throw new Error("READ_RESULT_INVALID");

    return res.status(200).json(validate(rows[0].evidence));
  } catch {
    return res.status(503).json({
      code:"PLATFORM_RECORDED_COMMISSION_UNAVAILABLE"
    });
  }
}

module.exports=Object.freeze({
  readPlatformRecordedCommissions,
  validate,
  enabled
});
