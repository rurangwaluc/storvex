"use strict";
// Single-entry provider checkout orchestration. A durable, restricted DB store
// MUST atomically claim a reference before a provider call and commit the
// provider link before returning it. An ambiguous outcome stays quarantined.
const {createSandboxCheckout}=require('./marketplaceFlutterwaveSandboxAdapter');
const {makeLaunchSplitInstruction}=require('./marketplaceLaunchSplitContract');
const REF=/^[A-Za-z0-9_-]{12,100}$/;
const CHECKOUT_HOSTS=new Set(['checkout.flutterwave.com','checkout-v2.dev-flutterwave.com']);
function stop(code='SVX_TEST_PROVIDER_SESSION_UNAVAILABLE'){
 const error=new Error(code);error.code=code;throw error;
}
const CHECKOUT_URL_PATTERN = /^https:\/\/(?:checkout\.flutterwave\.com\/v3\/hosted\/pay|checkout-v2\.dev-flutterwave\.com\/(?:pay|v3\/hosted\/pay))\/[A-Za-z0-9_/?=&%.-]+$/;
const isUrl = value => {
  if (typeof value !== 'string' || value.length > 2048 ||
      !CHECKOUT_URL_PATTERN.test(value)) return false;
  try { return new URL(value).href === value; }
  catch { return false; }
};

function makeM6AuthorizedSandboxSplit({
  custody, authority, env
}={}) {
  const denied=()=>stop('M6_SANDBOX_SPLIT_DENIED');
  const database='storvex_m6_genuine_test_20261125_273de3';

  if (
    !env ||
    env.NODE_ENV!=='development' ||
    env.STORVEX_M6_SANDBOX_PLAN_ENABLED!=='true' ||
    env.STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED!=='true' ||
    env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
    env.FLUTTERWAVE_LIVE_ENABLED!=='false' ||
    env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=='false' ||
    env.STORVEX_M6_LIVE_PILOT_ENABLED!=='false'
  ) denied();

  for (const value of [
    env.DATABASE_URL,
    env.STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL
  ]) {
    let url;
    try { url=new URL(value); }
    catch { denied(); }

    if (
      !['localhost','127.0.0.1'].includes(url.hostname) ||
      url.pathname!=='/'+database
    ) denied();
  }

  if (
    !custody ||
    !authority ||
    custody.authority!=='RESTRICTED_POSTGRES_BUYER_CHECKOUT' ||
    custody.checkoutAuthorized!==true ||
    custody.durable!==true ||
    custody.status!=='PENDING' ||
    custody.intentStatus!=='PROCESSING' ||
    custody.provider!=='FLUTTERWAVE' ||
    custody.countryCode!=='RW' ||
    custody.currency!=='RWF' ||
    custody.collectionMode!=='PLATFORM_COLLECTED' ||
    custody.stockReserved!==true ||
    custody.sessionRevalidatedUnderLock!==true ||
    custody.policySnapshotApproved!==true ||
    custody.policyApproved!==true ||
    custody.policyStatus!=='APPROVED' ||
    custody.commissionRateBps!==300 ||
    custody.commissionBaseKind!=='ITEM_SUBTOTAL' ||
    custody.sellerBearsProviderFee!==false ||
    custody.paymentVerified!==false ||
    custody.postingAuthorized!==false ||
    custody.payoutAuthorized!==false ||
    custody.financialOperationsEnabled!==false ||
    authority.source!=='RESTRICTED_POSTGRES_M6_SANDBOX_AUTHORITY' ||
    authority.environment!=='TEST' ||
    !authority.authorityId ||
    authority.sandboxCheckoutAuthorized!==true ||
    authority.providerBusinessIdentityVerified!==false ||
    authority.providerFeeTermsVerified!==false ||
    authority.settlementVerified!==false ||
    authority.paymentVerified!==false ||
    authority.postingAuthorized!==false ||
    authority.payoutAuthorized!==false ||
    authority.financialOperationsEnabled!==false ||
    authority.attemptId!==custody.attemptId ||
    authority.reference!==custody.reference ||
    authority.tenantId!==custody.tenantId ||
    authority.orderId!==custody.orderId ||
    authority.amount!==custody.amount ||
    authority.currency!==custody.currency ||
    authority.commissionPolicyId!==custody.commissionPolicyId ||
    authority.commissionRateBps!==300 ||
    authority.commissionBaseKind!=='ITEM_SUBTOTAL' ||
    authority.commissionBaseAmount!==custody.commissionBaseAmount ||
    authority.tenantId!=='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de' ||
    authority.providerSubaccountId!=='RS_575B26FBA80F3118EFBB09F280FC2DC8' ||
    authority.commissionPolicyId!=='svx_rw_3pct_gizmocean_v2' ||
    !Number.isFinite(Date.parse(authority.expiresAt)) ||
    Date.parse(authority.expiresAt)<=Date.now()
  ) denied();

  if (
    typeof custody.amount!=='string' ||
    typeof custody.commissionBaseAmount!=='string' ||
    !/^[1-9][0-9]{0,15}$/.test(custody.amount) ||
    !/^[1-9][0-9]{0,15}$/.test(custody.commissionBaseAmount)
  ) denied();

  const gross=BigInt(custody.amount);
  const base=BigInt(custody.commissionBaseAmount);

  if (
    gross>BigInt(Number.MAX_SAFE_INTEGER) ||
    base>gross
  ) denied();

  const commission=(base*300n+5000n)/10000n;

  if (commission>gross) denied();

  return Object.freeze({
    reference:custody.reference,
    currency:'RWF',
    amount:gross.toString(),
    commissionPolicyId:custody.commissionPolicyId,
    commissionRateBps:300,
    commissionBaseAmount:base.toString(),
    platformCommission:commission.toString(),
    subaccounts:Object.freeze([
      Object.freeze({
        id:authority.providerSubaccountId,
        transaction_charge_type:'flat',
        transaction_charge:commission.toString()
      })
    ]),
    providerFeeAmount:null,
    sellerSettlementAmount:null,
    paymentVerified:false,
    settlementVerified:false,
    postingAuthorized:false,
    payoutAuthorized:false
  });
}

async function persistentTestCheckout({custody,store,env,transport,redirectUrl,splitEvidence,sandboxAuthority}={}) {
 if(!custody||custody.authority!=='RESTRICTED_POSTGRES_BUYER_CHECKOUT'||custody.checkoutAuthorized!==true||custody.durable!==true||custody.status!=='PENDING'||custody.intentStatus!=='PROCESSING'||custody.provider!=='FLUTTERWAVE'||!REF.test(custody.reference||'')||custody.financialOperationsEnabled!==false||custody.postingAuthorized!==false||custody.payoutAuthorized!==false||custody.paymentVerified!==false||custody.stockReserved!==true||custody.policySnapshotApproved!==true||custody.sessionRevalidatedUnderLock!==true||custody.collectionMode!=='PLATFORM_COLLECTED'||custody.split!==null||custody.subaccounts!==null) stop();
 // The launch split requires TWO trusted pieces of restricted DB evidence, never buyer fields.
 // A missing verified seller-subaccount fails BEFORE claiming a provider reference.
 let splitInstruction = null;
 if (sandboxAuthority != null) {
    if (splitEvidence != null) stop('M6_MIXED_AUTHORITY_DENIED');
    splitInstruction=makeM6AuthorizedSandboxSplit({
      custody,authority:sandboxAuthority,env
    });
  } else if (env?.STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED === 'true') {
   try {
     if (!splitEvidence || splitEvidence.custody?.reference !== custody.reference ||
         splitEvidence.custody?.tenantId !== custody.tenantId ||
         splitEvidence.custody?.amount !== custody.amount ||
         splitEvidence.custody?.commissionPolicyId !== custody.commissionPolicyId ||
         splitEvidence.custody?.commissionRateBps !== custody.commissionRateBps) stop('SVX_TEST_SPLIT_EVIDENCE_UNAVAILABLE');
     splitInstruction=makeLaunchSplitInstruction(splitEvidence);
   }catch { stop('SVX_TEST_SPLIT_EVIDENCE_UNAVAILABLE'); }
 } else if(splitEvidence != null) stop('SVX_TEST_SPLIT_DISABLED');
 if(!store||typeof store.claim!=='function'||typeof store.confirm!=='function'||typeof store.quarantine!=='function')stop();
 if(!env||env.NODE_ENV!=='development'||env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true'||env.FLUTTERWAVE_LIVE_ENABLED==='true'||typeof transport!=='function') stop();
 const key=Object.freeze({tenantId:custody.tenantId,intentId:custody.intentId,attemptId:custody.attemptId,reference:custody.reference,buyerId:custody.buyerId,orderId:custody.orderId});
 // claim MUST be committed before it returns CLAIMED, with a unique DB constraint.
 const recovery=require('./marketplaceM6ProviderRecoveryJournal');
 const receiptDir=recovery.prepareJournal(env);
 const claim=await store.claim(key);
 if(!claim||claim.committed!==true||claim.reference!==key.reference||claim.attemptId!==key.attemptId||claim.tenantId!==key.tenantId)stop();
 if(claim.state==='READY'){
   if(!isUrl(claim.checkoutUrl))stop();
   return Object.freeze({status:'PENDING',reference:key.reference,checkoutUrl:claim.checkoutUrl,reused:true,paymentVerified:false,ledgerPosted:false});
 }
 if(claim.state!=='CLAIMED'||claim.firstClaim!==true)stop('SVX_TEST_PROVIDER_RECONCILIATION_REQUIRED');
 let issued;
 try{
   // Recheck expiry immediately before the provider POST.
   if (sandboxAuthority != null) {
     splitInstruction=makeM6AuthorizedSandboxSplit({
       custody,authority:sandboxAuthority,env
     });
   }
   issued=await createSandboxCheckout({intent:{tenantId:key.tenantId,provider:'FLUTTERWAVE',status:'PENDING',reference:key.reference,amount:Number(custody.amount),currency:custody.currency,country:custody.countryCode,collectionMode:'PLATFORM_COLLECTED',split:null,subaccounts:null},context:{serverAuthorized:true,reviewOnly:true,financialOperationsEnabled:false,tenantId:key.tenantId,country:custody.countryCode},customer:custody.customer,redirectUrl,env,transport,splitInstruction});
   recovery.retainProviderReceipt({
     dir:receiptDir,key,custody,issued
   });

 }catch(err){
    if (env.NODE_ENV === 'development') {
      const codes = new Set([
        'MARKETPLACE_FLW_SANDBOX_UNAVAILABLE',
        'MARKETPLACE_FLW_CONTRACT_DENIED',
        'MARKETPLACE_FLW_PROVIDER_REJECTED',
        'MARKETPLACE_FLW_BAD_RESPONSE',
        'MARKETPLACE_FLW_SPLIT_DISABLED'
      ]);
      console.error('[STORVEX TEST checkout]', {
        stage: 'PROVIDER_INITIATION',
        code: codes.has(err?.code) ? err.code : 'PROVIDER_TRANSPORT_OR_UNKNOWN'
      });
    }
    await store.quarantine(key).catch(()=>{});
    stop('SVX_TEST_PROVIDER_RECONCILIATION_REQUIRED');
  }
 let saved;
 if (env.NODE_ENV === 'development') {
    let urlCompatible = false;
    let sqlCompatible = false;
    let urlLength = null;
    try {
      const value = issued.checkoutUrl;
      urlLength = typeof value === 'string' ? value.length : null;
      urlCompatible = isUrl(value);
      sqlCompatible = typeof value === 'string' &&
        value.length <= 2048 &&
        (
          /^https:\/\/checkout[.]flutterwave[.]com\/v3\/hosted\/pay\/[A-Za-z0-9_/?=&%.-]+$/.test(value) ||
          /^https:\/\/checkout-v2[.]dev-flutterwave[.]com\/(?:pay|v3\/hosted\/pay)\/[A-Za-z0-9_/?=&%.-]+$/.test(value)
        );
    } catch {}
    console.error('[STORVEX TEST URL compatibility]', {
      javascriptAccepted: urlCompatible,
      postgresqlPatternAccepted: sqlCompatible,
      within2048Characters: urlLength !== null && urlLength <= 2048
    });
  }
  try{saved=await store.confirm({...key,checkoutUrl:issued.checkoutUrl});}catch(err){
    if (env.NODE_ENV === 'development') {
      const sqlstate = err?.code ?? err?.cause?.code;
      const message = err?.message ?? err?.cause?.message;
      const reason = message === 'CHECKOUT_URL_DENIED'
        ? 'CHECKOUT_URL_DENIED'
        : message === 'CHECKOUT_CONFIRM_DENIED'
        ? 'CHECKOUT_CONFIRM_DENIED'
        : 'OTHER_DATABASE_ERROR';

      console.error('[STORVEX TEST database confirmation]', {
        reason,
        sqlstate: typeof sqlstate === 'string' &&
          /^[A-Z0-9]{5}$/.test(sqlstate) ? sqlstate : 'UNKNOWN'
      });
    }
    if (env.NODE_ENV === 'development') {
      console.error('[STORVEX TEST checkout]', {
        stage: 'DATABASE_CHECKOUT_CONFIRMATION',
        code: 'CHECKOUT_CONFIRMATION_FAILED'
      });
    }
    await store.quarantine(key).catch(()=>{});
    stop('SVX_TEST_PROVIDER_RECONCILIATION_REQUIRED');
  }
 if(!saved||saved.committed!==true||saved.state!=='READY'||saved.reference!==key.reference||saved.attemptId!==key.attemptId||saved.checkoutUrl!==issued.checkoutUrl) stop();
 return Object.freeze({status:'PENDING',reference:key.reference,checkoutUrl:saved.checkoutUrl,reused:false,paymentVerified:false,ledgerPosted:false});
}
module.exports=Object.freeze({
  persistentTestCheckout,
  makeM6AuthorizedSandboxSplit
});
