"use strict";
/* Internal-only, signed verification events. This does not authenticate the
 * event issuer: the mint capability must stay inside an authenticated server
 * handler, never an HTTP request body or customer callback. It never accepts
 * payment amounts, statuses or provider results. No financial release. */
const {createHmac,randomBytes,timingSafeEqual} = require('node:crypto');
const ID=/^[A-Za-z0-9_-]{1,100}$/;
const EVENT=/^[A-Za-z0-9_-]{20,512}$/;
function deny(){throw new Error('WEB05_EVENT_UNTRUSTED');}
function to64(v){return Buffer.from(v,'utf8').toString('base64url');}
function sign(key,payload){return createHmac('sha256',key).update(payload).digest('base64url');}
function createWeb05SignedEventAdmission({key,now=()=>Date.now(),maxAgeMs=300000}={}){
 if(typeof key!=='string'||Buffer.byteLength(key,'utf8')<32||
   typeof now!=='function'||!Number.isSafeInteger(maxAgeMs)||maxAgeMs<1000||maxAgeMs>300000)deny();
 return Object.freeze({
  // Only pass `issue` to a trusted backend payment/transfer event producer.
  issue(event={}){
   if(!event||typeof event!=='object'||Array.isArray(event)||Object.keys(event).sort().join(',')!=='kind,recordId,tenantId')deny();
   const {kind,tenantId,recordId}=event;
   if(!['PAYMENT','TRANSFER'].includes(kind)||!ID.test(tenantId||'')||!ID.test(recordId||''))deny();
   const ts=now(); if(!Number.isSafeInteger(ts)||ts<=0)deny();
   const raw=JSON.stringify([1,kind,tenantId,recordId,ts,randomBytes(16).toString('hex')]);
   const payload=to64(raw); const token=payload+'.'+sign(key,payload);
   if(token.length>512)deny(); return token;
  },
  // Use this as createWeb05VerificationBridge({resolveTrustedEvent}).
  async resolveTrustedEvent(eventId){
   if(typeof eventId!=='string'||eventId.length>512)return deny();
   const parts=eventId.split('.');
   if(parts.length!==2||!EVENT.test(parts[0])||!/^[A-Za-z0-9_-]{43}$/.test(parts[1]))deny();
   const expected=Buffer.from(sign(key,parts[0])); const got=Buffer.from(parts[1]);
   if(expected.length!==got.length||!timingSafeEqual(expected,got))deny();
   let v;try{v=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));}catch{deny();}
   if(!Array.isArray(v)||v.length!==6||v[0]!==1||
      !['PAYMENT','TRANSFER'].includes(v[1])||!ID.test(v[2]||'')||!ID.test(v[3]||'')||
      !Number.isSafeInteger(v[4])||!(/^[a-f0-9]{32}$/).test(v[5]||''))deny();
   const age=now()-v[4];if(!Number.isFinite(age)||age<0||age>maxAgeMs)deny();
   return Object.freeze({eventId,kind:v[1],tenantId:v[2],recordId:v[3]});
  }
 });
}
module.exports=Object.freeze({createWeb05SignedEventAdmission});
