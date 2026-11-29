"use strict";

const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const express=require("express");

const DB="storvex_m6_genuine_test_20261125_273de3";

async function main(){

 const env=process.env;

 for(const [key,value] of Object.entries({
  NODE_ENV:"development",
  PLATFORM_OWNER_OTP_ENABLED:"true",
  STORVEX_MARKETPLACE_FLW_SANDBOX:"true",
  FLUTTERWAVE_LIVE_ENABLED:"false",
  STORVEX_MARKETPLACE_FLW_LIVE_ENABLED:"false",
  STORVEX_M6_LIVE_PILOT_ENABLED:"false"
 }))assert.equal(env[key],value);

 for(const key of [
  "DATABASE_URL",
  "DIRECT_URL",
  "STORVEX_M6_PLATFORM_COMMISSION_DATABASE_URL"
 ]){

  if(key==="DIRECT_URL"&&!env[key])continue;

  const u=new URL(env[key]);

  assert.ok(["localhost","127.0.0.1"].includes(u.hostname));
  assert.equal(u.pathname,"/"+DB);
 }

 const prisma=require("../src/config/database");

 const rows=await prisma.$queryRaw`
  SELECT current_database() AS name
 `;

 assert.equal(rows[0]?.name,DB);

 console.log("PASS: Actual isolated database");

 const {
  configurePlatformJwtMigration
 }=require("../src/modules/platform/platformJwtMigrationStartup");

 const keys=crypto.generateKeyPairSync("rsa",{
  modulusLength:3072,
  publicKeyEncoding:{type:"spki",format:"pem"},
  privateKeyEncoding:{type:"pkcs8",format:"pem"}
 });

 const issuer="storvex-m6-test";
 const audience="storvex-m6-platform";
 const kid="m6-owner-test";

 const configured=configurePlatformJwtMigration({
  enabled:true,
  mode:"rs256-only",
  issuer:{
   privateKey:keys.privateKey,
   kid,
   issuer,
   audience,
   ttlSeconds:900
  },
  verifier:{
   publicKeys:{[kid]:keys.publicKey},
   issuer,
   audience
  }
 });

 assert.equal(configured.mode,"rs256-only");

 console.log("PASS: Existing RS256 startup configured");

 const auth=require(
  "../src/modules/platform/platform.auth.routes"
 );

 const {
  requirePlatformAuth,
  requirePlatformRole
 }=require("../src/modules/platform/platform.auth.middleware");

 const {
  readPlatformRecordedCommissions
 }=require("../src/modules/marketplace/marketplaceM6PlatformRecordedCommission");

 const app=express();

 app.disable("x-powered-by");

 app.use(express.json({limit:"8kb"}));

 app.use((req,res,next)=>{
  res.set("Cache-Control","no-store");
  if(req.headers.origin)
   return res.status(403).json({code:"M6_ORIGIN_DENIED"});
  next();
 });

 const policyPath=
 "/svx_rw_3pct_gizmocean_v2/approve-3-percent-seller-fee";

 app.get("/health",(req,res)=>res.json({
  status:"OK",
  environment:"TEST",
  credentialMode:"RS256_ONLY",
  financialPostingEnabled:false
 }));

 app.use("/api/platform/auth",(req,res,next)=>{

  const allowed=
   (req.method==="POST"&&
    ["/otp/request","/otp/verify"].includes(req.path))||
   (req.method==="GET"&&req.path==="/me");

  if(!allowed)return res.status(403).end();

  next();

 },auth);

 app.get(
  "/api/platform/marketplace/commission-policies/recorded-summary",
  requirePlatformAuth,
  requirePlatformRole("PLATFORM_OWNER"),
  readPlatformRecordedCommissions
 );

 app.use(
  "/api/platform/marketplace/commission-policies",
  (req,res)=>res.status(403).json({
   code:"M6_ACCEPTANCE_READ_ONLY"
  })
 );

 app.use((req,res)=>res.status(404).end());

 app.use((err,req,res,next)=>{
  res.status(500).json({code:"M6_APPROVAL_HOST_ERROR"});
 });

 const server=app.listen(5111,"127.0.0.1");

 server.on("error",()=>{
  console.error("STOP: Approval host could not start");
  process.exit(1);
 });

 await new Promise(resolve=>server.once("listening",resolve));

 try{

  const response=await fetch(
   "http://127.0.0.1:5111/api/platform/marketplace/commission-policies/recorded-summary"
  );

  assert.equal(response.status,401);

  console.log("PASS: Unauthenticated financial read denied");
  console.log("READY: http://127.0.0.1:5111");
  console.log("RS256 ONLY / TEST ONLY / READ ONLY");

 }catch(error){

  server.close();
  throw error;
 }

 for(const signal of ["SIGINT","SIGTERM"]){
  process.once(signal,()=>{
   server.close(async()=>{
    await prisma.$disconnect();
    process.exit(0);
   });
  });
 }
}

main().catch(error=>{
 console.error("M6 APPROVAL STARTUP STOPPED",{
  name:error.name,
  code:error.code||"STARTUP_DENIED"
 });
 process.exitCode=1;
});
