"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const express=require("express");
const {createM6LiveRouteMount}=require("./marketplaceM6LiveRouteMount");
const TENANT="27f6b58b-6b89-4aa4-a68e-fa7b21bec8de";
const flags={NODE_ENV:"production",STORVEX_M6_LIVE_PILOT_ENABLED:"true",FLUTTERWAVE_LIVE_ENABLED:"true",STORVEX_M6_LIVE_HTTP_WEBHOOK_READY:"true",STORVEX_M6_LIVE_PILOT_TENANT_ID:TENANT,STORVEX_MARKETPLACE_FLW_SANDBOX:"false"};
async function serve(env, getHost, cb){
 const app=express();
 app.use("/api/marketplace/payments",createM6LiveRouteMount({env,getHost}));
 app.use(express.json());
 app.post("/other",(req,res)=>res.json({parsed:req.body?.hello}));
 const s=app.listen(0,"127.0.0.1");
 try{await new Promise(resolve=>s.listening?resolve():s.once("listening",resolve));
 await cb(`http://127.0.0.1:${s.address().port}`);}finally{await new Promise(resolve=>s.close(resolve));}
}
const path="/api/marketplace/payments/flutterwave/live-pilot-webhook";
const send=(base)=>fetch(base+path,{method:"POST",headers:{"content-type":"application/json","verif-hash":"invalid"},body:'{"event":"charge.completed"}'});
test("default disabled: rejects before host lookup",async()=>{let calls=0;await serve({},()=>{calls++;throw Error("UNEXPECTED")},async b=>{const r=await send(b);assert.equal(r.status,503);assert.equal(calls,0);assert.equal(r.headers.get("cache-control"),"no-store");});});
test("all flags but no installed host: denies",async()=>{await serve(flags,()=>null,async b=>{assert.equal((await send(b)).status,503);});});
test("mixed TEST and LIVE fails closed",async()=>{await serve({...flags,STORVEX_MARKETPLACE_FLW_SANDBOX:"true"},()=>{throw Error("UNEXPECTED")},async b=>{assert.equal((await send(b)).status,503);});});
test("verified host gets raw request before global JSON parser",async()=>{let calls=0;const host=express.Router();host.post("/flutterwave/live-pilot-webhook",express.raw({type:"application/json",limit:"64kb"}),(req,res)=>{calls++;assert.ok(Buffer.isBuffer(req.body));res.status(401).json({error:"WEBHOOK_REJECTED"});});await serve(flags,()=>({router:host}),async b=>{const r=await send(b);assert.equal(r.status,401);assert.equal(calls,1);});});
test("existing routes unaffected; no live path on GET",async()=>{await serve({},()=>null,async b=>{let r=await fetch(b+path);assert.equal(r.status,404);r=await fetch(b+"/other",{method:"POST",headers:{"content-type":"application/json"},body:'{"hello":"world"}'});assert.equal((await r.json()).parsed,"world");});});
