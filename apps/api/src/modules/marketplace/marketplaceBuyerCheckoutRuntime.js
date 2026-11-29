"use strict";
// TEST ONLY. Dedicated restricted PostgreSQL connection, never the shared app Prisma client.
const { createBuyerTestCheckoutHttp } = require('./marketplaceBuyerTestCheckoutHttp');
const { reserveBuyerAttemptReview } = require('./marketplaceBuyerAttemptCustodyBoundary');
const {createCheckoutSessionStore,QUERIES}=require('./marketplaceBuyerCheckoutSessionStore');
const {persistentTestCheckout}=require('./marketplaceBuyerProviderPersistentCheckout');
const {SQL: SELLER_REVIEW_SQL}=require('./marketplaceSellerOwnershipReader');
const {SQL: VERIFIED_SELLER_SQL, loadCommittedSellerSplitEvidence}=require('./marketplaceM3CommittedSellerEvidence');
const M6_SANDBOX_AUTHORITY_SQL =
  'SELECT public."marketplaceM6ReadSandboxSellerAuthority"($1,$2) AS authority';

const M6_RETURN_SQL =
 'SELECT public."marketplaceM6ReadBuyerPaymentReturn"($1,$2,$3) AS expected';

function m6SandboxAuthorityEnabled(env) {
  return env.NODE_ENV === 'development' &&
    env.STORVEX_M6_SANDBOX_PLAN_ENABLED === 'true' &&
    env.STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED === 'true' &&
    env.STORVEX_MARKETPLACE_FLW_SANDBOX === 'true' &&
    env.FLUTTERWAVE_LIVE_ENABLED === 'false' &&
    env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED === 'false' &&
    env.STORVEX_M6_LIVE_PILOT_ENABLED === 'false';
}

const ID = /^[A-Za-z_][A-Za-z0-9_]{2,62}$/;
const ERROR = 'BUYER_CHECKOUT_RUNTIME_UNAVAILABLE';
function deny(){ const e=new Error(ERROR);e.code=ERROR;throw e; }
function allowed(env){return env.NODE_ENV==='development' && env.STORVEX_MARKETPLACE_FLW_SANDBOX==='true' && env.FLUTTERWAVE_LIVE_ENABLED!=='true' && env.STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED==='true';}
function newExecutor({env=process.env,clientFactory,transactionClient}={}) {
  if(!allowed(env) || typeof env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL!=='string' ||
     env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL.length<20 ||
     env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL===env.DATABASE_URL ||
     env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL===env.DIRECT_URL ||
     !ID.test(env.STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE||'')) deny();
  const make=clientFactory||(()=>{const {PrismaClient}=require('@prisma/client');return new PrismaClient({datasources:{db:{url:env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL}}});});
  return async (_restrictedDb,{sql,params})=>{
    if(!Array.isArray(params) || !((sql==='SELECT public."marketplaceBuyerReserveTestAttemptReview"($1,$2,$3,$4,$5,$6,$7) AS custody'&&params.length===7)||
       (Object.values(QUERIES).includes(sql) && params.length===(sql===QUERIES.confirm?5:4)) ||
       ((sql===SELLER_REVIEW_SQL || sql===VERIFIED_SELLER_SQL) && params.length===2) ||
       (sql===M6_RETURN_SQL &&
         params.length===3 &&
         m6SandboxAuthorityEnabled(env) &&
         env.STORVEX_M6_PAYMENT_RETURN_ENABLED==='true') ||
        (sql===M6_SANDBOX_AUTHORITY_SQL &&
        params.length===2 &&
        m6SandboxAuthorityEnabled(env))))deny();
    const client=transactionClient||make();
    if(!client || typeof client.$queryRawUnsafe!=='function' || (!transactionClient && typeof client.$disconnect!=='function'))deny();
    try {
      // Check the actual login role and reject privilege-bearing database identities.
      const proof=await client.$queryRawUnsafe(`SELECT current_user::text AS role,
        r.rolsuper AS superuser, r.rolbypassrls AS bypassrls,
        has_table_privilege(current_user,'public."MarketplaceVerifiedTransaction"','INSERT') AS can_verify_write,
        has_table_privilege(current_user,'public."MarketplaceLedgerEvent"','INSERT') AS can_journal_write
        FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`);
      if(!Array.isArray(proof)||proof.length!==1||proof[0].role!==env.STORVEX_BUYER_CHECKOUT_RESTRICTED_ROLE ||
         proof[0].superuser!==false||proof[0].bypassrls!==false||proof[0].can_verify_write!==false||proof[0].can_journal_write!==false)deny();
      // M6 sandbox: require the actual isolated PostgreSQL database.
      // A configured connection string alone is not sufficient evidence.
      if (env.STORVEX_M6_SANDBOX_PLAN_ENABLED === 'true') {
        const expectedDatabase =
          'storvex_m6_genuine_test_20261125_273de3';

        if (
          env.FLUTTERWAVE_LIVE_ENABLED !== 'false' ||
          env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED !== 'false' ||
          env.STORVEX_M6_LIVE_PILOT_ENABLED !== 'false'
        ) deny();

        for (const value of [
          env.DATABASE_URL,
          env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL
        ]) {
          const url = new URL(value);
          if (
            !['localhost', '127.0.0.1'].includes(url.hostname) ||
            url.pathname !== '/' + expectedDatabase
          ) deny();
        }

        const identity = await client.$queryRawUnsafe(
          'SELECT current_database()::text AS database'
        );

        if (
          !Array.isArray(identity) ||
          identity.length !== 1 ||
          identity[0].database !== expectedDatabase
        ) deny();
      }

      return await client.$queryRawUnsafe(sql,...params);
    } catch(err){
      if (env.NODE_ENV === 'development') {
        const code = err?.code ?? err?.cause?.code;
        const message = err?.message ?? err?.cause?.message;

        const reason =
          message === 'CHECKOUT_URL_DENIED'
            ? 'CHECKOUT_URL_DENIED'
          : message === 'CHECKOUT_CONFIRM_DENIED'
            ? 'CHECKOUT_CONFIRM_DENIED'
          : 'OTHER_EXECUTOR_ERROR';

        
if (
  process.env.NODE_ENV==="development" &&
  process.env.STORVEX_M6_SANDBOX_PLAN_ENABLED==="true" &&
  process.env.STORVEX_MARKETPLACE_FLW_SANDBOX==="true" &&
  process.env.FLUTTERWAVE_LIVE_ENABLED==="false" &&
  process.env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED==="false" &&
  process.env.STORVEX_M6_LIVE_PILOT_ENABLED==="false"
) {
  const diagnosticError=err;

  const rawState=String(
    diagnosticError?.meta?.code ||
    diagnosticError?.cause?.code ||
    "UNKNOWN"
  );

  const state=/^[A-Z0-9]{5}$/.test(rawState)
    ?rawState:"UNKNOWN";

  const categories={
    "42501":"INSUFFICIENT_PRIVILEGE",
    "42883":"UNDEFINED_FUNCTION",
    "42703":"UNDEFINED_COLUMN",
    "42P01":"UNDEFINED_TABLE",
    "42804":"DATATYPE_MISMATCH",
    "22P02":"INVALID_TEXT_REPRESENTATION",
    "23502":"NOT_NULL_VIOLATION",
    "23503":"FOREIGN_KEY_VIOLATION",
    "23505":"UNIQUE_VIOLATION",
    "23514":"CHECK_VIOLATION",
    "40001":"SERIALIZATION_FAILURE",
    "40P01":"DEADLOCK",
    "P0001":"DATABASE_POLICY_REJECTION",
    "25P02":"TRANSACTION_ALREADY_ABORTED",
    "25006":"READ_ONLY_TRANSACTION",
    "42601":"SQL_SYNTAX_ERROR",
    "55000":"OBJECT_STATE_INVALID",
    "0A000":"FEATURE_NOT_SUPPORTED"
  };

  console.error("[M6 POSTGRESQL ROOT FAILURE]",{
    prismaCode:diagnosticError?.code==="P2010"
      ?"P2010":"OTHER",
    postgresState:state,
    category:categories[state]||"UNCLASSIFIED"
  });
}

console.error('[STORVEX TEST restricted SQL]', {
          operation: sql === QUERIES.confirm
            ? 'CONFIRM'
            : sql === QUERIES.claim
            ? 'CLAIM'
            : sql === QUERIES.quarantine
            ? 'QUARANTINE'
            : 'OTHER',
          reason,
          sqlstate: typeof code === 'string' &&
            /^[A-Z0-9]{5}$/.test(code)
              ? code : 'UNKNOWN'
        });
      }
      deny();
    }
    finally {if(!transactionClient)await client.$disconnect();}
  };
}
function buildBuyerCheckoutHandler({env=process.env,clientFactory,transport}={}) {
  // No database, network or secrets resolved at module load. Explicit flags required.
  let runRestricted;
  try {runRestricted=newExecutor({env,clientFactory});} catch (_) {return createBuyerTestCheckoutHttp({env});}
  const restrictedDb=Object.freeze({roleVerified:true,canPostFinancials:false,canTransfer:false});
  const reserveRestrictedPendingIntent=async ({buyerId,orderId,sessionHandle},execute=runRestricted)=>{
    // Stable retry key per buyer/order. This is server-only and is not accepted in req.body.
    // The restricted function enforces active session, ownership, approved policy and stock.
    const {createHmac}=require('node:crypto');
    const secret=env.STORVEX_BUYER_CHECKOUT_CUSTODY_HMAC_SECRET;
    if(typeof secret!=='string'||secret.length<32)deny();
    const idempotencyKey=createHmac('sha256',secret).update(JSON.stringify(['buyer-test-checkout',buyerId,orderId])).digest('hex');
    const result=await reserveBuyerAttemptReview({buyerId,sessionId:sessionHandle,orderId,
      idempotencyKey,restrictedDb,hmacSecret:secret,runRestricted:execute,
      requireSplitPolicy:env.STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED==='true',
      sandboxReview:m6SandboxAuthorityEnabled(env)});
    // Forward verified DB custody evidence after the autocommitted query resolves.
    // Never synthesize or elevate missing attestations in JavaScript.
    if(result.checkoutAuthorized!==true||result.status!=='PENDING')deny();
    return result;
  };
  const providerTransport=transport||((url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(10000)}));
  const store=createCheckoutSessionStore({execute:({sql,params})=>runRestricted(restrictedDb,{sql,params}),diagnostics:env.NODE_ENV==='development'});
  const initiate=async ({buyerId,orderId,sessionHandle,redirectUrl})=>{
    if (env.STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED==='true') {
      // Review-only configuration must stop before creating durable custody.
      if (!m6SandboxAuthorityEnabled(env) &&
          env.STORVEX_M3_COMMITTED_SELLER_AUTHORITY_ENABLED!=='true') {
        const pending=new Error(ERROR);
        pending.code='MARKETPLACE_TEST_SELLER_SETTLEMENT_PENDING';
        throw pending;
      }
      // Both SQL contracts and all validation execute in one restricted transaction.
      // No provider call or external use of the evidence until the commit resolves.
      const make=clientFactory||(()=>{const {PrismaClient}=require('@prisma/client');return new PrismaClient({datasources:{db:{url:env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL}}});});
      const client=make();
      let prepared;
      try {
        if(typeof client?.$transaction!=='function'||typeof client?.$disconnect!=='function')deny();
        prepared=await client.$transaction(async tx=>{
          const execute=newExecutor({env,clientFactory,transactionClient:tx});
          const custody=await reserveRestrictedPendingIntent({buyerId,orderId,sessionHandle},execute);
          if (m6SandboxAuthorityEnabled(env)) {
            const authority=await readM6SandboxAuthority({
              env,custody,execute
            });

            // Validate exact money before any external operation.
            const gross=BigInt(custody.amount);
            const base=BigInt(custody.commissionBaseAmount);

            if (
              gross<=0n ||
              gross>BigInt(Number.MAX_SAFE_INTEGER) ||
              base<=0n ||
              base>gross ||
              custody.sellerBearsProviderFee!==false
            ) deny();

            const commission=(base*300n+5000n)/10000n;

            if (commission>gross) deny();

            require('./marketplaceBuyerProviderPersistentCheckout')
              .makeM6AuthorizedSandboxSplit({
                custody,authority,env
              });

            return {custody,sandboxAuthority:authority};
          }

          const splitEvidence=await loadCommittedSellerSplitEvidence({custody,restrictedDb,runRestricted:execute});
          require('./marketplaceLaunchSplitContract').makeLaunchSplitInstruction(splitEvidence);
          return {custody,splitEvidence};
        },{isolationLevel:'Serializable',maxWait:3000,timeout:10000});
      } finally {if(typeof client?.$disconnect==='function')await client.$disconnect();}
      const {custody,splitEvidence,sandboxAuthority}=prepared;
      const issued=await persistentTestCheckout({custody,store,env,transport:providerTransport,redirectUrl,splitEvidence,sandboxAuthority});
      return Object.freeze({status:'PENDING',reference:issued.reference,checkoutUrl:issued.checkoutUrl,
        amount:custody.amount,currency:custody.currency,paymentVerified:false,ledgerPosted:false,
        commissionPosted:false,financialOperationsEnabled:false,payoutAuthorized:false});
    }
    const custody=await reserveRestrictedPendingIntent({buyerId,orderId,sessionHandle});
    const issued=await persistentTestCheckout({custody,store,env,transport:providerTransport,redirectUrl});
    return Object.freeze({status:'PENDING',reference:issued.reference,checkoutUrl:issued.checkoutUrl,
      amount:custody.amount,currency:custody.currency,paymentVerified:false,ledgerPosted:false,
      commissionPosted:false,financialOperationsEnabled:false,payoutAuthorized:false});
  };
  return createBuyerTestCheckoutHttp({env,reserveRestrictedPendingIntent,transport:providerTransport,initiate});
}
async function readM6SandboxAuthority({
  env=process.env,
  custody,
  execute
}={}) {
  if (
    !m6SandboxAuthorityEnabled(env) ||
    typeof execute !== 'function' ||
    !custody ||
    custody.authority !== 'RESTRICTED_POSTGRES_BUYER_CHECKOUT' ||
    custody.status !== 'PENDING' ||
    custody.stockReserved !== true ||
    custody.policySnapshotApproved !== true ||
    custody.paymentVerified !== false ||
    custody.postingAuthorized !== false ||
    custody.payoutAuthorized !== false ||
    custody.financialOperationsEnabled !== false
  ) deny();

  const rows = await execute({
    roleVerified:true,
    canPostFinancials:false,
    canTransfer:false
  },{
    sql:M6_SANDBOX_AUTHORITY_SQL,
    params:[custody.attemptId,custody.reference]
  });

  if (!Array.isArray(rows) || rows.length !== 1) deny();

  const a = rows[0].authority;

  if (
    !a ||
    a.source !== 'RESTRICTED_POSTGRES_M6_SANDBOX_AUTHORITY' ||
    a.environment !== 'TEST' ||
    !a.authorityId ||
    a.attemptId !== custody.attemptId ||
    a.reference !== custody.reference ||
    a.tenantId !== custody.tenantId ||
    a.orderId !== custody.orderId ||
    a.amount !== custody.amount ||
    a.currency !== 'RWF' ||
    a.commissionPolicyId !== custody.commissionPolicyId ||
    a.commissionRateBps !== 300 ||
    a.commissionBaseKind !== 'ITEM_SUBTOTAL' ||
    a.commissionBaseAmount !== custody.commissionBaseAmount ||
    !/^RS_[A-Za-z0-9]{8,100}$/.test(a.providerSubaccountId || '') ||
    a.sandboxCheckoutAuthorized !== true ||
    a.providerBusinessIdentityVerified !== false ||
    a.providerFeeTermsVerified !== false ||
    a.settlementVerified !== false ||
    a.paymentVerified !== false ||
    a.postingAuthorized !== false ||
    a.payoutAuthorized !== false ||
    a.financialOperationsEnabled !== false ||
    !Number.isFinite(Date.parse(a.expiresAt)) ||
    Date.parse(a.expiresAt) <= Date.now()
  ) deny();

  return Object.freeze({...a});
}

module.exports=Object.freeze({
  buildBuyerCheckoutHandler,
  newExecutor,
  readM6SandboxAuthority
});
