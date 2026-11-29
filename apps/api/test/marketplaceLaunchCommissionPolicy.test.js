"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const { RW_LAUNCH, validatedPolicySnapshot, selectEffectivePolicy } = require('../src/modules/marketplace/marketplaceLaunchCommissionPolicy');
const date = x => new Date(x);
const t='27f6b58b-6b89-4aa4-a68e-fa7b21bec8de';
const old={id:'legacy_policy',tenantId:t,version:1,status:'APPROVED',rateBps:500,commissionBase:'ITEM_SUBTOTAL',currency:'RWF',countryCode:'RW',approvedAt:date('2026-11-11T11:00:00Z'),effectiveFrom:date('2026-11-11T11:01:00Z'),approvedByPlatformUserId:'owner_1',cancelledAt:null};
const successor={...old,id:'successor_policy',version:2,rateBps:300,approvedAt:date('2026-11-12T11:00:00Z'),effectiveFrom:date('2026-11-12T11:01:00Z')};
test('launch rate is exactly 3%',()=>assert.equal(RW_LAUNCH.rateBps,300));
test('new effective policy chosen at future date',()=>{
 const r=selectEffectivePolicy([old,successor],{tenantId:t,at:date('2026-11-13T12:00:00Z')});
 assert.equal(r.policyId,'successor_policy');assert.equal(r.rateBps,300);
 assert.equal(r.postingAuthorized,false);assert.equal(r.financialOperationsEnabled,false);
 assert.equal(Object.isFrozen(r),true);
});
test('historical 5% is accessible only with explicit historical flag',()=>{
 assert.throws(()=>selectEffectivePolicy([old,successor],{tenantId:t,at:date('2026-11-11T12:00:00Z')}),/NOT_AUTHORIZED/);
 const r=selectEffectivePolicy([old,successor],{tenantId:t,at:date('2026-11-11T12:00:00Z'),allowHistorical:true});
 assert.equal(r.rateBps,500);
});
test('cross tenant and draft policy rejected',()=>{
 assert.throws(()=>validatedPolicySnapshot(successor,{tenantId:'another_tenant',at:date('2026-11-13T12:00:00Z')}),/NOT_AUTHORIZED/);
 assert.throws(()=>validatedPolicySnapshot({...successor,status:'DRAFT'},{tenantId:t,at:date('2026-11-13T12:00:00Z')}),/NOT_AUTHORIZED/);
});
test('backdating and invalid approval chronology rejected',()=>{
 assert.throws(()=>validatedPolicySnapshot(successor,{tenantId:t,at:date('2026-11-11T12:00:00Z')}),/NOT_AUTHORIZED/);
 assert.throws(()=>validatedPolicySnapshot({...successor,approvedAt:date('2026-11-14T12:00:00Z')},{tenantId:t,at:date('2026-11-15T12:00:00Z')}),/NOT_AUTHORIZED/);
});
test('conflicting effective dates rejected',()=>{
 assert.throws(()=>selectEffectivePolicy([successor,{...successor,id:'other',version:3}],{tenantId:t,at:date('2026-11-13T12:00:00Z')}),/NOT_AUTHORIZED/);
});
