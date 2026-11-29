/** Standalone verifier adapter. Server-only; unmounted. Do not accept untrusted public keys. */
const crypto = require('node:crypto');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF=/^svx_live_[A-Za-z0-9_-]{12,90}$/;
const POLICY='STORVEX_M6_PROVIDER_TEST_APPROVAL_V1';
const CORE=['reference','tenantId','orderId','intentId','attemptId'];
const fail=()=>{const e=new Error('M6_OWNER_SIGNATURE_NOT_VERIFIED');e.code=e.message;e.status=403;throw e;};
const canon=x=>JSON.stringify(x);
function b64url(s){if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s))fail();const b=Buffer.from(s,'base64url');if(b.toString('base64url')!==s)fail();return b;}
function buildMessage(core, approval){
 if(!core||!approval||!REF.test(core.reference||'')||!UUID.test(core.tenantId||'')||!UUID.test(core.orderId||'')||
 !CORE.every(k=>typeof core[k]==='string'&&core[k].length>0)||
 approval.policy!==POLICY||approval.reference!==core.reference||approval.tenantId!==core.tenantId||
 approval.orderId!==core.orderId||approval.intentId!==core.intentId||approval.attemptId!==core.attemptId||
 approval.commissionRateBps!==300||approval.currency!=='RWF'||approval.provider!=='FLUTTERWAVE_TEST'||
 approval.providerCheckoutAuthorized!==true||approval.paymentVerified!==false||approval.payoutAuthorized!==false||
 approval.financialReleaseAuthorized!==false||typeof approval.ownerId!=='string'||!UUID.test(approval.ownerId)||
 typeof approval.nonce!=='string'||!/^[A-Za-z0-9_-]{24,128}$/.test(approval.nonce)||
 typeof approval.issuedAt!=='string'||typeof approval.expiresAt!=='string')fail();
 const issued=Date.parse(approval.issuedAt),expires=Date.parse(approval.expiresAt);
 if(!Number.isFinite(issued)||!Number.isFinite(expires)||expires<=issued||expires-issued>15*60*1000||
 issued>Date.now()+60*1000||expires<=Date.now())fail();
 return Buffer.from(canon({policy:POLICY,reference:core.reference,tenantId:core.tenantId,orderId:core.orderId,
 intentId:core.intentId,attemptId:core.attemptId,commissionRateBps:300,currency:'RWF',provider:'FLUTTERWAVE_TEST',
 providerCheckoutAuthorized:true,paymentVerified:false,payoutAuthorized:false,financialReleaseAuthorized:false,
 ownerId:approval.ownerId,nonce:approval.nonce,issuedAt:approval.issuedAt,expiresAt:approval.expiresAt}),'utf8');
}
/** Verify cryptographic signature PLUS mandatory independent authority check. The caller supplies
 * an immutable committed custody core, trusted pinned public key, and a server-only DB checker.
 * The DB checker MUST prove active Platform Owner membership and nonce uniqueness/consumption.
 */
function createOwnerSignatureVerifier({pinnedPublicKey,verifyActivePlatformOwnerAndNonce,now}={}){
 if(typeof verifyActivePlatformOwnerAndNonce!=='function'||!pinnedPublicKey)fail();
 let key;try{key=pinnedPublicKey?.type==='public'?pinnedPublicKey:crypto.createPublicKey(pinnedPublicKey);}catch{fail();}
 if(key.asymmetricKeyType!=='ed25519')fail();
 return async function verifyPlatformOwnerSignature(core){
  const record=await verifyActivePlatformOwnerAndNonce({core,phase:'load'});
  if(!record||typeof record!=='object'||!record.approval||!record.signature||!record.evidenceId)fail();
  const msg=buildMessage(core,record.approval);
  const sig=b64url(record.signature);if(sig.length!==64||!crypto.verify(null,msg,key,sig))fail();
  const auth=await verifyActivePlatformOwnerAndNonce({core,phase:'verify',ownerId:record.approval.ownerId,
   nonce:record.approval.nonce,evidenceId:record.evidenceId,signature:record.signature});
  if(auth!==true)fail();
  return Object.freeze({...Object.fromEntries(CORE.map(k=>[k,core[k]])),type:'PLATFORM_OWNER_SIGNED',
   verified:true,signatureVerified:true,evidenceId:record.evidenceId,
   verifiedAt:record.approval.issuedAt,expiresAt:record.approval.expiresAt});
 };
}
module.exports={createOwnerSignatureVerifier,buildMessage,POLICY};
