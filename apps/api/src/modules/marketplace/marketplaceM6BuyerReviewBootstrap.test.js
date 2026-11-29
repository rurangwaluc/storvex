'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {bootstrapM6BuyerReviewHost,parseScoped}=require('./marketplaceM6BuyerReviewBootstrap');
const key='a'.repeat(40);
const db='storvex_m6_positive_acceptance_20261123_pg15';
const w='m6_review_writer_login';const r='m6_review_reader_login';
const env={NODE_ENV:'test',STORVEX_M6_BUYER_HOST_BOOTSTRAP_ENABLED:'true',
 STORVEX_M6_CUSTODY_BRIDGE_REVIEW_ENABLED:'true',STORVEX_M6_BUYER_HTTP_REVIEW_ENABLED:'true',
 STORVEX_M6_REFERENCE_HMAC_KEY:key,STORVEX_M6_BUYER_REVIEW_ORIGIN:'http://localhost:3002',
 STORVEX_M6_BUYER_REVIEW_WRITER_LOGIN_ROLE:w,STORVEX_M6_BUYER_REVIEW_READER_LOGIN_ROLE:r,
 STORVEX_M6_BUYER_REVIEW_WRITER_DATABASE_URL:`postgresql://${w}:password@localhost:55469/${db}`,
 STORVEX_M6_BUYER_REVIEW_READER_DATABASE_URL:`postgresql://${r}:password@localhost:55469/${db}`};
test('default disabled, no database clients instantiated',async()=>{
 let n=0;const result=await bootstrapM6BuyerReviewHost({env:{NODE_ENV:'test'},PrismaClient:class{constructor(){n++}}});
 assert.equal(result,null);assert.equal(n,0);
});
test('LIVE and production denied before database creation',async()=>{
 for(const override of [{NODE_ENV:'production'},{FLUTTERWAVE_LIVE_ENABLED:'true'},{STORVEX_M6_LIVE_PILOT_ENABLED:'true'}]){
 let n=0;await assert.rejects(bootstrapM6BuyerReviewHost({env:{...env,...override},PrismaClient:class{constructor(){n++}}}));assert.equal(n,0);
 }
});
test('distinct scoped credentials required',()=>{
 assert.throws(()=>parseScoped({...env,STORVEX_M6_BUYER_REVIEW_READER_DATABASE_URL:env.STORVEX_M6_BUYER_REVIEW_WRITER_DATABASE_URL}));
 assert.throws(()=>parseScoped({...env,DATABASE_URL:env.STORVEX_M6_BUYER_REVIEW_WRITER_DATABASE_URL}));
 assert.throws(()=>parseScoped({...env,STORVEX_M6_BUYER_REVIEW_READER_DATABASE_URL:env.STORVEX_M6_BUYER_REVIEW_READER_DATABASE_URL.replace('55469','5432')}));
 assert.throws(()=>parseScoped({...env,STORVEX_M6_BUYER_REVIEW_WRITER_DATABASE_URL:env.STORVEX_M6_BUYER_REVIEW_WRITER_DATABASE_URL.replace(db,'postgres')}));
});
test('role proof rejects privileged login and closes both clients',async()=>{
 let closes=0;
 class Fake{async $queryRaw(){return [{role:w,superuser:true,bypassrls:false,createrole:false,can_set_role:true,direct_payment_write:false,direct_ledger_write:false}]};async $disconnect(){closes++}}
 await assert.rejects(bootstrapM6BuyerReviewHost({env,PrismaClient:Fake}),{code:'M6_REVIEW_LOGIN_PRIVILEGES_DENIED'});
 assert.equal(closes,2);
});
test('both login checks required and host closes both clients',async()=>{
 let made=0,closes=0;
 class Fake{constructor(){this.name=++made;this.$transaction=async()=>{};}
 async $queryRaw(){return [{role:this.name===1?w:r,superuser:false,bypassrls:false,createrole:false,can_set_role:true,direct_payment_write:false,direct_ledger_write:false}]}
 async $disconnect(){closes++}}
 const result=await bootstrapM6BuyerReviewHost({env,PrismaClient:Fake});
 assert.ok(result.host.writerDb);assert.equal(result.host.origin,'http://localhost:3002');
 await result.close();assert.equal(closes,2);
});
