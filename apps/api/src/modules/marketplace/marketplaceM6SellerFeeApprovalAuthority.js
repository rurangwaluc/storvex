"use strict";

const {
 getPlatformJwtMigrationState
}=require("../platform/platformJwtMigrationState");

const DB="/storvex_m6_genuine_test_20261125_273de3";

function createAuthority({
 env=process.env,
 getState=getPlatformJwtMigrationState
}={}){

 return function requireM6SellerFeeAuthority(req,res,next){

  const deny=(status,code)=>{
   res.set("Cache-Control","no-store");
   return res.status(status).json({code});
  };

  if(env.STORVEX_M6_SELLER_FEE_APPROVAL_TEST_ENABLED!=="true"){
   return next();
  }

  if(
   env.NODE_ENV!=="development" ||
   env.STORVEX_MARKETPLACE_FLW_SANDBOX!=="true" ||
   env.FLUTTERWAVE_LIVE_ENABLED!=="false" ||
   env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=="false" ||
   env.STORVEX_M6_LIVE_PILOT_ENABLED!=="false"
  )return deny(503,"M6_APPROVAL_SCOPE_DENIED");

  try{
   const db=new URL(env.DATABASE_URL);
   if(
    db.pathname!==DB ||
    !["localhost","127.0.0.1"].includes(db.hostname)
   )return deny(503,"M6_APPROVAL_SCOPE_DENIED");
  }catch{
   return deny(503,"M6_APPROVAL_SCOPE_DENIED");
  }

  const match=/^Bearer ([^\s]+)$/i.exec(
   req.headers?.authorization||""
  );

  if(!match || match[1].length>8192)
   return deny(401,"M6_APPROVAL_TOKEN_REQUIRED");

  let verified;

  try{
   const state=getState();

   if(typeof state?.verifier?.verify!=="function")
    return deny(503,"M6_APPROVAL_AUTHORITY_UNAVAILABLE");

   verified=state.verifier.verify(match[1]);

  }catch{
   return deny(401,"M6_APPROVAL_TOKEN_INVALID");
  }

  if(
   verified?.credentialVersion!=="RS256" ||
   verified.platformUserId!==req.platformUser?.id ||
   req.platformUser?.isActive!==true ||
   req.platformUser?.role!=="PLATFORM_OWNER"
  )return deny(403,"M6_APPROVAL_OWNER_DENIED");

  return next();
 };
}

module.exports=Object.freeze({createAuthority});
