
"use strict";

const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");

const DB="storvex_m6_genuine_test_20261125_273de3";

function prepareJournal(env){

 const dir=env.STORVEX_M6_PROVIDER_RECEIPT_DIR;

 if(!dir)return null;

 if(
  env.NODE_ENV!=="development" ||
  env.STORVEX_M6_SANDBOX_PLAN_ENABLED!=="true" ||
  env.STORVEX_MARKETPLACE_FLW_SANDBOX!=="true" ||
  env.FLUTTERWAVE_LIVE_ENABLED!=="false" ||
  env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=="false" ||
  env.STORVEX_M6_LIVE_PILOT_ENABLED!=="false"
 )throw Error("M6_JOURNAL_ENVIRONMENT_DENIED");

 const u=new URL(env.DATABASE_URL);

 if(
  !["localhost","127.0.0.1"].includes(u.hostname) ||
  u.pathname!=="/"+DB ||
  !path.isAbsolute(dir)
 )throw Error("M6_JOURNAL_LOCATION_DENIED");

 const info=fs.lstatSync(dir);

 if(
  !info.isDirectory() ||
  info.isSymbolicLink() ||
  info.uid!==process.getuid() ||
  (info.mode&0o777)!==0o700 ||
  fs.realpathSync(dir)!==path.resolve(dir)
 )throw Error("M6_JOURNAL_PERMISSION_DENIED");

 fs.accessSync(dir,fs.constants.W_OK);

 const fd=fs.openSync(dir,"r");

 try{fs.fsyncSync(fd);}
 finally{fs.closeSync(fd);}

 return dir;
}

function retainProviderReceipt({dir,key,custody,issued}){

 if(!dir)return;

 if(
  !/^svx_test_[a-f0-9]{56}$/.test(key.reference||"") ||
  issued.reference!==key.reference ||
  issued.provider!=="FLUTTERWAVE" ||
  issued.status!=="PENDING" ||
  issued.verified!==false ||
  custody.currency!=="RWF" ||
  !/^[1-9][0-9]{0,15}$/.test(custody.amount||"") ||
  !/^https:\/\/(?:checkout[.]flutterwave[.]com\/v3\/hosted\/pay\/|checkout-v2[.]dev-flutterwave[.]com\/(?:pay|v3\/hosted\/pay)\/)[A-Za-z0-9_-]+\/?$/.test(issued.checkoutUrl||"")
 )throw Error("M6_RECEIPT_DENIED");

 for(const k of [
  "tenantId","intentId","attemptId","orderId","buyerId"
 ]){
  if(!/^[A-Za-z0-9_-]{1,160}$/.test(key[k]||""))
   throw Error("M6_RECEIPT_IDENTITY_DENIED");
 }

 const record={
  version:1,
  environment:"TEST",
  provider:"FLUTTERWAVE",
  retainedAt:new Date().toISOString(),
  ...key,
  amount:custody.amount,
  currency:custody.currency,
  checkoutUrl:issued.checkoutUrl,
  paymentVerified:false,
  financialPostingPerformed:false,
  payoutAuthorized:false
 };

 const target=path.join(dir,key.reference+".json");

 const tmp=path.join(
  dir,"."+crypto.randomBytes(16).toString("hex")+".tmp"
 );

 try{
  const fd=fs.openSync(tmp,"wx",0o600);

  try{
   fs.writeFileSync(fd,JSON.stringify(record)+"\n");
   fs.fsyncSync(fd);
  }finally{
   fs.closeSync(fd);
  }

  fs.linkSync(tmp,target);

  const dfd=fs.openSync(dir,"r");

  try{fs.fsyncSync(dfd);}
  finally{fs.closeSync(dfd);}

 }finally{
  if(fs.existsSync(tmp))fs.unlinkSync(tmp);
 }
}

module.exports=Object.freeze({
 prepareJournal,retainProviderReceipt
});
