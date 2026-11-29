"use strict";
// Isolated M6 TEST purchase host. No financial workers or LIVE payments.
const express=require("express");
const boundary=require("../src/modules/marketplace/marketplaceM6PurchaseBoundary");
const env=process.env;
async function main(){
 // Dedicated financial acceptance startup boundary.
 if(
   env.NODE_ENV!=="development" ||
   env.STORVEX_MARKETPLACE_FLW_SANDBOX!=="true" ||
   env.STORVEX_M6_FINANCIAL_ACCEPTANCE_ONLY!=="true" ||
   env.FLUTTERWAVE_LIVE_ENABLED!=="false" ||
   env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=="false" ||
   env.STORVEX_M6_LIVE_PILOT_ENABLED!=="false"
 )throw new Error("FINANCIAL_ACCEPTANCE_BOUNDARY_DENIED");

 for(const key of [
   "DATABASE_URL",
   "DIRECT_URL",
   "STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL",
   "STORVEX_WEB05_RESTRICTED_DATABASE_URL"
 ]){
   if(key==="DIRECT_URL"&&!env[key])continue;

   const u=new URL(env[key]);

   if(
     !["postgres:","postgresql:"].includes(u.protocol) ||
     !["localhost","127.0.0.1"].includes(u.hostname) ||
     u.pathname!=="/"+boundary.DB
   )throw new Error("ACCEPTANCE_DATABASE_DENIED");
 }
 
 const required = {
   NODE_ENV:"development",
   STORVEX_M6_BUYER_PREPARE_COMMIT_TEST_ENABLED:"false",
   STORVEX_M6_SANDBOX_PLAN_ENABLED:"false",
   STORVEX_MARKETPLACE_TEST_SPLIT_ENABLED:"false",
   STORVEX_MARKETPLACE_FLW_SANDBOX:"true",
   STORVEX_BUYER_TEST_CHECKOUT_HTTP_ENABLED:"true",
   FLUTTERWAVE_LIVE_ENABLED:"false",
   STORVEX_MARKETPLACE_FLW_LIVE_ENABLED:"false",
   STORVEX_M6_LIVE_PILOT_ENABLED:"false"
 };

 for(const [key,value] of Object.entries(required)){
   if(env[key]!==value)
     throw new Error("M6_REQUIRED_FLAG_DENIED");
 }



 const prisma=require("../src/config/database");
 const rows=await prisma.$queryRaw`SELECT current_database() AS name`;
 if(rows[0]?.name!==boundary.DB)throw new Error("Wrong actual database");
 const app=express();app.disable("x-powered-by");
 app.locals.storvexM6BrowserRollback=false;
 app.locals.storvexM6BrowserPurchase=false;

 app.use((req,res,next)=>{
  const origin=req.headers.origin;
  if(origin&&!/^http:\/\/(localhost|127\.0\.0\.1):3001$/.test(origin))return res.status(403).end();
  if(origin){res.set("Access-Control-Allow-Origin",origin);res.set("Vary","Origin");res.set("Access-Control-Allow-Headers","Authorization, Content-Type, Accept");res.set("Access-Control-Allow-Methods","GET, POST, OPTIONS");}
  if(req.method==="OPTIONS")return res.status(204).end();
  res.set("Cache-Control","no-store");next();
 });
 app.get("/health",(req,res)=>res.json({status:"OK",mode:"M6_BROWSER_PURCHASE_TEST"}));
 app.use("/api/marketplace",(req,res,next)=>{
  const get=req.method==="GET"&&(/^\/(markets|catalogue|products|stores|customer\/me|customer\/orders)$/.test(req.path)||/^\/stores\/[^/]+(?:\/products\/[^/]+(?:\/(reviews|comments))?)?$/.test(req.path));
  
   const post=req.method==="POST"&&(
     [
       "/requests/review",
       "/customer/purchase/test-review",
       "/customer/purchase/test-rollback",
       "/customer/purchase/test-prepare",
       "/customer/payments/test-return",
       "/customer/otp/request",
       "/customer/otp/verify"
     ].includes(req.path) ||
     /^\/customer\/orders\/[A-Za-z0-9_-]{1,160}\/payments\/test-checkout$/.test(req.path)
   );

  const financialRead=req.method==="GET" &&
      /^\/operator\/tenants\/[A-Za-z0-9_-]{1,128}\/orders\/[A-Za-z0-9_-]{1,128}\/financial-summary$/.test(req.path);

  const acceptanceAuth=req.method==="POST" &&
    ["/customer/otp/request","/customer/otp/verify"]
      .includes(req.path);

  if(!get&&!financialRead&&!acceptanceAuth)return res.status(403).json({code:"M6_BROWSER_ROUTE_DENIED"});next();
 },express.json({limit:"12kb"}),require("../src/modules/marketplace/marketplace.public.routes"));
 app.use((req,res)=>res.status(404).json({code:"M6_BROWSER_ROUTE_NOT_FOUND"}));
 app.use((error,req,res,next)=>res.status(500).json({code:"M6_BROWSER_HOST_ERROR"}));
 const server=app.listen(5109,"127.0.0.1",()=>console.log("M6 BROWSER PURCHASE HOST: READY / localhost:5109 / isolated DB verified / TEST only"));
 server.on("error",()=>{console.error("M6 purchase host could not bind localhost:5109");process.exit(1);});
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>server.close(async()=>{await prisma.$disconnect();process.exit(0);}));
}
main().catch(error=>{
 const code=String(error.code||error.message||"");
 console.error("M6_STARTUP_DETAIL",
   /^[A-Z0-9_ -]{1,160}$/.test(code)
     ?code:error.name);
 console.error("M6 browser host refused startup: verify isolated configuration and database availability");process.exit(1);});
