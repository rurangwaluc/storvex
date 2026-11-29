"use strict";
// No application workers, payment route, webhooks, or provider bootstrap.
const express=require("express");
const boundary=require("../src/modules/marketplace/marketplaceM6PurchaseBoundary");
const env=process.env;
async function main(){
 boundary.assertEnabled(env);
 for(const key of ["DIRECT_URL","STORVEX_BUYER_CHECKOUT_RESTRICTED_DATABASE_URL"]){
  if(!env[key])continue;
  boundary.assertEnabled({...env,DATABASE_URL:env[key]});
 }
 if(env.STORVEX_M6_BUYER_PREPARE_COMMIT_TEST_ENABLED!=="false")throw new Error("Commit must be disabled");
 const prisma=require("../src/config/database");
 const rows=await prisma.$queryRaw`SELECT current_database() AS name`;
 if(rows[0]?.name!==boundary.DB)throw new Error("Wrong actual database");
 const app=express();app.disable("x-powered-by");app.locals.storvexM6BrowserRollback=true;
 app.use((req,res,next)=>{
  const origin=req.headers.origin;
  if(origin&&!/^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(origin))return res.status(403).end();
  if(origin){res.set("Access-Control-Allow-Origin",origin);res.set("Vary","Origin");res.set("Access-Control-Allow-Headers","Authorization, Content-Type, Accept");res.set("Access-Control-Allow-Methods","GET, POST, OPTIONS");}
  if(req.method==="OPTIONS")return res.status(204).end();
  res.set("Cache-Control","no-store");next();
 });
 app.get("/health",(req,res)=>res.json({status:"OK",mode:"M6_BROWSER_ROLLBACK_ONLY"}));
 app.use("/api/marketplace",(req,res,next)=>{
  const get=req.method==="GET"&&(/^\/(markets|catalogue|products|stores|customer\/me|customer\/orders|customer\/purchase\/test-capability)$/.test(req.path)||/^\/stores\/[^/]+(?:\/products\/[^/]+(?:\/(reviews|comments))?)?$/.test(req.path));
  const post=req.method==="POST"&&["/requests/review","/customer/purchase/test-review","/customer/purchase/test-rollback","/customer/otp/request","/customer/otp/verify"].includes(req.path);
  if(!get&&!post)return res.status(403).json({code:"M6_BROWSER_ROUTE_DENIED"});next();
 },express.json({limit:"12kb"}),require("../src/modules/marketplace/marketplace.public.routes"));
 app.use((req,res)=>res.status(404).json({code:"M6_BROWSER_ROUTE_NOT_FOUND"}));
 app.use((error,req,res,next)=>res.status(500).json({code:"M6_BROWSER_HOST_ERROR"}));
 const server=app.listen(5000,"127.0.0.1",()=>console.log("M6 BROWSER ROLLBACK HOST: READY / localhost:5000 / isolated DB verified / no payment routes"));
 server.on("error",()=>{console.error("M6 host could not bind localhost:5000; stop normal API first");process.exit(1);});
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>server.close(async()=>{await prisma.$disconnect();process.exit(0);}));
}
main().catch(()=>{console.error("M6 browser host refused startup: verify isolated configuration and database availability");process.exit(1);});
