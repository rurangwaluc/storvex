"use strict";

const {newExecutor}=
 require("./marketplaceBuyerCheckoutRuntime");

const {verifySandboxBuyerReturn}=
 require("./marketplaceFlutterwaveSandboxAdapter");

async function loadExpected({
 buyerId,sessionId,reference,env
}){

 const execute=newExecutor({env});

 const rows=await execute({
  roleVerified:true,
  canPostFinancials:false,
  canTransfer:false
 },{
  sql:'SELECT public."marketplaceM6ReadBuyerPaymentReturn"($1,$2,$3) AS expected',
  params:[buyerId,sessionId,reference]
 });

 return rows.length===1?rows[0].expected:null;
}

function createHandler({
 env=process.env,
 load=loadExpected,
 verify=verifySandboxBuyerReturn,
 transport=(url,options)=>fetch(url,{
  ...options,signal:AbortSignal.timeout(15000)
 })
}={}){

 return async function paymentReturn(req,res){

  res.set("Cache-Control","no-store");

  if(
   req.app?.locals?.storvexM6BrowserPurchase!==true ||
   env.NODE_ENV!=="development" ||
   env.STORVEX_M6_SANDBOX_PLAN_ENABLED!=="true" ||
   env.STORVEX_MARKETPLACE_FLW_SANDBOX!=="true" ||
   env.STORVEX_M6_PAYMENT_RETURN_ENABLED!=="true" ||
   env.FLUTTERWAVE_LIVE_ENABLED!=="false" ||
   env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=="false" ||
   env.STORVEX_M6_LIVE_PILOT_ENABLED!=="false"
  )return res.status(404).json({
   code:"PAYMENT_RETURN_DISABLED"
  });

  const buyerId=req.marketplaceCustomer?.id;
  const session=req.marketplaceCustomerSession;

  if(
   !buyerId || !session?.id ||
   session.customerId!==buyerId ||
   session.isRevoked!==false ||
   !Number.isFinite(Date.parse(session.expiresAt)) ||
   Date.parse(session.expiresAt)<=Date.now()
  )return res.status(401).json({
   code:"CUSTOMER_SESSION_REQUIRED"
  });

  const body=req.body;

  if(
   !body || typeof body!=="object" ||
   Array.isArray(body) ||
   Object.keys(body).sort().join(",")!==
    "reference,transactionId" ||
   typeof body.reference!=="string" ||
   typeof body.transactionId!=="string" ||
   !/^svx_test_[a-f0-9]{56}$/.test(body.reference) ||
   !/^[1-9][0-9]{0,14}$/.test(body.transactionId)
  )return res.status(400).json({
   code:"PAYMENT_RETURN_INVALID"
  });

  try{

   
   if (
    env.STORVEX_M6_RETURN_DIAGNOSTICS==="true" &&
    req.app?.locals?.storvexM6BrowserPurchase===true
   ){
    const fs=require("node:fs");

    const owner=JSON.parse(fs.readFileSync(
     env.STORVEX_M6_RETURN_OWNER_FILE,"utf8"
    ));

    console.log("[M6 RETURN IDENTITY]",{
     buyerMatchesPaymentOwner:buyerId===owner.buyerId,
     referenceMatches:body.reference===owner.reference,
     sessionMatchesBuyer:session.customerId===buyerId,
     sessionRevoked:session.isRevoked,
     sessionActive:Date.parse(session.expiresAt)>Date.now()
    });
   }

const expected=await load({
    buyerId,sessionId:session.id,
    reference:body.reference,env
   });

   
   if (
    env.STORVEX_M6_RETURN_DIAGNOSTICS==="true"
   ){
    console.log("[M6 RETURN READER]",{
     paymentFound:Boolean(expected),
     referenceMatched:expected?.reference===body.reference
    });
   }

   if(!expected || expected.reference!==body.reference)
    return res.status(404).json({
     code:"PAYMENT_NOT_FOUND"
    });

   // D4.35: the authenticated committed database state wins over the return URL.
   // This handler performs no financial posting, settlement or transfer.
   if (expected.paymentStatus === "PAID" || expected.attemptStatus === "VERIFIED") {
    if (expected.paymentStatus !== "PAID" || expected.attemptStatus !== "VERIFIED" ||
        expected.orderStatus !== "CONFIRMED" || expected.orderConfirmed !== true ||
        expected.providerTransactionId !== body.transactionId ||
        expected.currency !== "RWF" || !/^[1-9][0-9]*$/.test(String(expected.amount)) ||
        typeof expected.orderNumber !== "string" || !expected.orderNumber ||
        typeof expected.orderId !== "string" || !expected.orderId) {
     return res.status(409).json({code:"COMMITTED_PAYMENT_STATE_UNCONFIRMED"});
    }
    return res.json({
     state:"PAID", source:"COMMITTED_DATABASE", providerVerified:true,
     paymentRecorded:true, financialPostingPerformed:false,
     orderStatus:expected.orderStatus, orderId:expected.orderId,
     orderNumber:expected.orderNumber, amount:expected.amount,
     currency:expected.currency, seller:expected.seller,
     fulfilment:expected.fulfilment, paymentMethod:"Online payment (Flutterwave)"
    });
   }

   const result=await verify({
    id:Number(body.transactionId),
    expected,env,transport
   });

   return res.json({
    ...result,
    orderId:expected.orderId,
    seller:expected.seller,
    fulfilment:expected.fulfilment
   });

  }catch{

   return res.status(503).json({
    code:"PAYMENT_VERIFICATION_UNAVAILABLE"
   });
  }
 };
}

module.exports={createHandler,loadExpected};
