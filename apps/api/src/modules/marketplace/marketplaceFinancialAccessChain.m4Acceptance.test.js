"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const {createMarketplaceFinancialAccessChain} = require('./marketplaceFinancialAccessChain');
const {MembershipAccessError} = require('../auth/businessMembership.service');
const TOKEN = 'a'.repeat(64);
const tenantA='tenant_a', tenantB='tenant_b', accountId='account_a';
function response(){return {statusCode:200,body:null,headers:{},set(k,v){this.headers[k]=v;return this},status(n){this.statusCode=n;return this},json(x){this.body=x;return this}}}
function request(tenantId=tenantA, cookie=`storvex_account_session=${TOKEN}`, extras={}){return {params:{tenantId},headers:{cookie},body:{},query:{},...extras}}
async function invoke({tenant=tenantA, cookie, authenticated={accountId}, membershipTenant=tenantA, role='OWNER', active=true, failAuth=false, membershipAccount=accountId, requestExtras={}, resolverError=null}={}){
 let authCalls=0, memberCalls=0, continued=false;
 const middleware=createMarketplaceFinancialAccessChain({
  prisma:{},
  accountSessions:{authenticate:async token=>{authCalls++; assert.equal(token,TOKEN); if(failAuth)throw Error('unavailable'); return authenticated}},
  membershipResolver:async ({accountId:account,tenantId:requested})=>{memberCalls++; assert.equal(account,accountId); assert.equal(requested,tenant); if(resolverError)throw resolverError; return {accountId:membershipAccount,tenantId:membershipTenant,membershipId:'membership_a',role,status:active?'ACTIVE':'INACTIVE'};}
 });
 const req=request(tenant,cookie===undefined?`storvex_account_session=${TOKEN}`:cookie,requestExtras);const res=response();
 await middleware[0](req,res,()=>middleware[1](req,res,()=>{continued=true}));
 return {req,res,authCalls,memberCalls,continued};
}
test('authorized OWNER own tenant: reaches protected handler only',async()=>{const x=await invoke();assert.equal(x.continued,true);assert.deepEqual(x.req.marketplaceFinancialOwner,{accountId,membershipId:'membership_a',tenantId:tenantA});});
test('foreign tenant denied using authenticated account fixture',async()=>{const x=await invoke({tenant:tenantB,membershipTenant:tenantA});assert.equal(x.continued,false);assert.equal(x.res.statusCode,403);});
for(const role of ['MANAGER','CASHIER','SELLER','STOREKEEPER','TECHNICIAN','PLATFORM_ADMIN'])test(`${role} cannot access owner finance`,async()=>{const x=await invoke({role});assert.equal(x.continued,false);assert.equal(x.res.statusCode,403);});
test('missing session denied before membership query',async()=>{const x=await invoke({cookie:''});assert.equal(x.res.statusCode,401);assert.equal(x.authCalls,0);assert.equal(x.memberCalls,0);});
test('duplicate session cookie denied before membership query',async()=>{const x=await invoke({cookie:`storvex_account_session=${TOKEN}; storvex_account_session=${TOKEN}`});assert.equal(x.res.statusCode,401);assert.equal(x.authCalls,0);});
test('account authenticator unavailable fails closed',async()=>{const x=await invoke({failAuth:true});assert.equal(x.res.statusCode,503);assert.equal(x.continued,false);});
test('inactive account session denied',async()=>{const x=await invoke({authenticated:null});assert.equal(x.res.statusCode,401);assert.equal(x.continued,false);});
test('membership for another account denied',async()=>{const x=await invoke({membershipAccount:'other_account'});assert.equal(x.res.statusCode,403);assert.equal(x.continued,false);});
test('missing membership denied',async()=>{const x=await invoke({resolverError:new MembershipAccessError('MEMBERSHIP_REQUIRED')});assert.equal(x.res.statusCode,403);assert.equal(x.continued,false);});
test('spoofed body tenant rejected',async()=>{const x=await invoke({requestExtras:{body:{tenantId:tenantB}}});assert.equal(x.res.statusCode,403);assert.equal(x.continued,false);});
test('spoofed query tenant rejected',async()=>{const x=await invoke({requestExtras:{query:{tenantId:tenantB}}});assert.equal(x.res.statusCode,403);assert.equal(x.continued,false);});
test('no record of financial amounts is returned by authorization chain',async()=>{const x=await invoke();assert.equal(x.res.body,null);assert.equal(x.req.marketplaceFinancialOwner.tenantId,tenantA);});
