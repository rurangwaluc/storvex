'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), crypto=require('node:crypto');
const {createOwnerSignatureVerifier,buildMessage,POLICY}=require('./marketplaceM6OwnerSignatureVerifier');
const pair=crypto.generateKeyPairSync('ed25519');
const core={reference:'svx_live_abcdefghijklmnopqr',tenantId:'00000000-0000-4000-8000-000000000001',orderId:'00000000-0000-4000-8000-000000000002',intentId:'intent-a',attemptId:'attempt-a'};
function record(c=core){const issuedAt=new Date(Date.now()-1000).toISOString(),expiresAt=new Date(Date.now()+120000).toISOString();const approval={...c,policy:POLICY,commissionRateBps:300,currency:'RWF',provider:'FLUTTERWAVE_TEST',providerCheckoutAuthorized:true,paymentVerified:false,payoutAuthorized:false,financialReleaseAuthorized:false,ownerId:'00000000-0000-4000-8000-000000000003',nonce:'abcdefghijklmnopqrstuvwxyz123456',issuedAt,expiresAt};return {approval,signature:crypto.sign(null,buildMessage(c,approval),pair.privateKey).toString('base64url'),evidenceId:'owner-proof-0000000000001'};}
const verify=(r,cb=async ({phase})=>phase==='verify'?true:r,publicKey=pair.publicKey)=>createOwnerSignatureVerifier({pinnedPublicKey:publicKey,verifyActivePlatformOwnerAndNonce:cb});
test('signed custody binding accepted with independent owner/nonce adapter',async()=>{const result=await verify(record())(core);assert.equal(result.signatureVerified,true);assert.equal(result.providerCheckoutAuthorized,undefined)});
test('wrong reference replay denied',async()=>assert.rejects(()=>verify(record())({...core,reference:'svx_live_otherreference00001'}),/M6_OWNER_SIGNATURE_NOT_VERIFIED/));
test('signed content tampering denied',async()=>{const r=record();r.approval.intentId='different';await assert.rejects(()=>verify(r)(core),/M6_OWNER_SIGNATURE_NOT_VERIFIED/)});
test('signature tampering denied',async()=>{const r=record();r.signature=crypto.randomBytes(64).toString('base64url');await assert.rejects(()=>verify(r)(core),/M6_OWNER_SIGNATURE_NOT_VERIFIED/)});
test('independent owner and nonce denial fails closed',async()=>{const r=record();await assert.rejects(()=>verify(r,async({phase})=>phase==='load'?r:false)(core),/M6_OWNER_SIGNATURE_NOT_VERIFIED/)});
test('missing authority adapter denied',()=>assert.throws(()=>createOwnerSignatureVerifier({pinnedPublicKey:pair.publicKey}),/M6_OWNER_SIGNATURE_NOT_VERIFIED/));
test('wrong public key denied',async()=>{const other=crypto.generateKeyPairSync('ed25519');await assert.rejects(()=>verify(record(),undefined,other.publicKey)(core),/M6_OWNER_SIGNATURE_NOT_VERIFIED/)});
test('expired approval denied',async()=>{const r=record();r.approval.expiresAt=new Date(Date.now()-1000).toISOString();await assert.rejects(()=>verify(r)(core),/M6_OWNER_SIGNATURE_NOT_VERIFIED/)});
test('test-only scope enforced',async()=>{const r=record();r.approval.provider='FLUTTERWAVE_LIVE';await assert.rejects(()=>verify(r)(core),/M6_OWNER_SIGNATURE_NOT_VERIFIED/)});
