"use strict";
const {test}=require('node:test'),assert=require('node:assert/strict');
const {SQL,loadSellerOwnershipReview}=require('./marketplaceSellerOwnershipReader');
const attemptId='svx_att_1234567890123456',reference='svx_test_1234567890123456';
const restrictedDb={roleVerified:true,canPostFinancials:false,canTransfer:false};
const candidate={source:'RESTRICTED_POSTGRES_TENANT_OWNERSHIP',reviewOnly:true,
 tenantId:'tenant_test_123456',provider:'FLUTTERWAVE',countryCode:'RW',currency:'RWF',
 status:'PENDING_VERIFICATION',providerSubaccountId:'RS_1234567890123456',
 settlementFingerprint:'a'.repeat(64),verificationEvidenceId:null,
 providerBusinessIdentityVerified:false,settlementVerified:false,checkoutAuthorized:false,
 splitCheckoutEnabled:false,payoutEnabled:false,financialOperationsEnabled:false};
const load=(value,override={})=>loadSellerOwnershipReview({attemptId,reference,restrictedDb,
 runRestricted:async(db,q)=>{assert.equal(q.sql,SQL);assert.deepEqual(q.params,[attemptId,reference]);return [{candidate:value}];},...override});
test('pending seller candidate remains review-only',async()=>{const c=await load(candidate);assert.equal(c.reviewOnly,true);assert.equal(c.checkoutAuthorized,false);assert.equal(c.splitCheckoutEnabled,false);assert.ok(Object.isFrozen(c));});
test('missing candidate denied',async()=>{await assert.rejects(load(null));});
test('foreign or forged source denied',async()=>{await assert.rejects(load({...candidate,source:'BROWSER'}));});
test('financial activation denied',async()=>{for(const f of ['checkoutAuthorized','splitCheckoutEnabled','payoutEnabled','financialOperationsEnabled','providerBusinessIdentityVerified'])await assert.rejects(load({...candidate,[f]:true}));});
test('wrong provider id or fingerprint denied',async()=>{await assert.rejects(load({...candidate,providerSubaccountId:'bad'}));await assert.rejects(load({...candidate,settlementFingerprint:'bad'}));});
test('unrestricted executor denied before db',async()=>{let n=0;await assert.rejects(load(candidate,{restrictedDb:{...restrictedDb,canPostFinancials:true},runRestricted:()=>{n++}}));assert.equal(n,0);});
test('query failure denies access',async()=>{await assert.rejects(load(candidate,{runRestricted:async()=>{throw Error('DATABASE_SECRET')}}));});
test('invalid attempt reference denied before db',async()=>{let n=0;await assert.rejects(load(candidate,{reference:'bad',runRestricted:()=>{n++}}));assert.equal(n,0);});
