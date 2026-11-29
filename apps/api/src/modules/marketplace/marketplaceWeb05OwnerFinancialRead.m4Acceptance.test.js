'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
const calls = {read:0};
let cookie = 'a'.repeat(64);
let readImpl = async () => {calls.read++; return {verified:true, storvexFee:'3750'};};
let handler;
try {
  Module._load = function(request, parent, isMain) {
    if (request === '../auth/businessAccess.guard') return { readAccountSessionCookie: () => cookie };
    if (request === './marketplaceWeb05SellerFinancialService') return {readWeb05SellerFinancialForOwner: (...args) => readImpl(...args)};
    return originalLoad.apply(this, arguments);
  };
  ({createGetSellerFinancialSummary:handler} = require('./marketplaceWeb05OwnerFinancialRead'));
} finally { Module._load = originalLoad; }
const owner = Object.freeze({tenantId:'tenant_test',accountId:'account_test',membershipId:'membership_test'});
function res(){ return {headers:{},statusCode:200,body:null,set(k,v){this.headers[k]=v;return this},status(s){this.statusCode=s;return this},json(b){this.body=b;return this}}; }
function req(overrides={}) {return {marketplaceFinancialOwner:owner,params:{orderId:'order_test'},...overrides}; }
function reset(){calls.read=0;cookie='a'.repeat(64);}
test('valid owner and session: release gate returns 503, never queries financial reader', async()=>{reset();const r=res();await handler() (req(),r);assert.equal(r.statusCode,503);assert.equal(r.body.verified,false);assert.equal(r.body.canRequestPayout,false);assert.equal(r.body.canApproveSettlement,false);assert.equal(calls.read,0);assert.equal(r.headers['Cache-Control'],'no-store');});
test('missing owner: 403 without database read',async()=>{reset();const r=res();await handler()(req({marketplaceFinancialOwner:null}),r);assert.equal(r.statusCode,403);assert.equal(calls.read,0);});
test('missing session: 403 without database read',async()=>{reset();cookie=null;const r=res();await handler()(req(),r);assert.equal(r.statusCode,403);assert.equal(calls.read,0);});
test('malformed session token: 403 without database read',async()=>{reset();cookie='not-a-real-session';const r=res();await handler()(req(),r);assert.equal(r.statusCode,403);assert.equal(calls.read,0);});
test('missing order id: 403 without database read',async()=>{reset();const r=res();await handler()(req({params:{}}),r);assert.equal(r.statusCode,403);assert.equal(calls.read,0);});
test('malformed tenant id: 403 without database read',async()=>{reset();const r=res();await handler()(req({marketplaceFinancialOwner:{...owner,tenantId:'../other'}}),r);assert.equal(r.statusCode,403);assert.equal(calls.read,0);});
