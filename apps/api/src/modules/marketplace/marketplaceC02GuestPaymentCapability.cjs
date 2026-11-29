'use strict';
// Unmounted guest payment capability contract. NOT a payment or custody authority.
const crypto=require('node:crypto');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NONCE=/^[a-f0-9]{64}$/;
const TTL=15*60*1000;
function deny(){throw Object.assign(new Error('GUEST_PAYMENT_DENIED'),{code:'GUEST_PAYMENT_DENIED'});}
function keyCheck(key){if(!Buffer.isBuffer(key)||key.length!==32)deny();}
function mac(key,body){return crypto.createHmac('sha256',key).update('storvex:guest-payment:v1:'+body).digest();}
function validId(v){return typeof v==='string'&&UUID.test(v);}
// Issue only after trusted server creation of a guest order; never from tracking credentials.
function issue({order,checkoutId,key,now=Date.now()}={}){
 keyCheck(key);
 if(!order||order.marketplaceCustomerId!==null||!validId(order.id)||!validId(order.tenantId)||!validId(checkoutId)||!Number.isSafeInteger(now)||now<0||now>Number.MAX_SAFE_INTEGER-TTL)deny();
 const claims={v:1,orderId:order.id,tenantId:order.tenantId,checkoutId,nonce:crypto.randomBytes(32).toString('hex'),iat:now,exp:now+TTL};
 const body=Buffer.from(JSON.stringify(claims)).toString('base64url');
 return body+'.'+mac(key,body).toString('base64url');
}
function verify({token,key,orderId,tenantId,checkoutId,now=Date.now()}={}){
 keyCheck(key);
 if(typeof token!=='string'||token.length>2048||! /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)||!Number.isSafeInteger(now)||!validId(orderId)||!validId(tenantId)||!validId(checkoutId))deny();
 const [body,sig]=token.split('.');const supplied=Buffer.from(sig,'base64url');
 if(supplied.length!==32||supplied.toString('base64url')!==sig||!crypto.timingSafeEqual(mac(key,body),supplied))deny();
 let c;try{c=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));}catch{deny();}
 if(!c||c.v!==1||c.orderId!==orderId||c.tenantId!==tenantId||c.checkoutId!==checkoutId||typeof c.nonce!=='string'||!NONCE.test(c.nonce)||!Number.isSafeInteger(c.iat)||c.iat<0||!Number.isSafeInteger(c.exp)||c.exp-c.iat!==TTL||now<c.iat||now>=c.exp)deny();
 return Object.freeze({subject:'MARKETPLACE_GUEST_PAYMENT_REVIEW',orderId,tenantId,checkoutId,nonceDigest:crypto.createHash('sha256').update(c.nonce).digest('hex'),expiresAt:c.exp,providerCheckoutAuthorized:false,paymentVerified:false,payoutAuthorized:false});
}
// This is NOT a replay store. A restricted database must atomically bind nonceDigest
// to the committed order, reservation and one idempotent payment attempt.
module.exports=Object.freeze({issue,verify,TTL});
