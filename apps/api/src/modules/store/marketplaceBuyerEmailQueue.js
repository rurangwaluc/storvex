"use strict";
const prisma=require('../../config/database');
const {sendEmailMessage}=require('../notifications');
const crypto=require('node:crypto');
const keyFor=(tenant,id,event)=>crypto.createHash('sha256').update(JSON.stringify([tenant,id,event])).digest('hex');
async function enqueue(tenant,request,event,to,subject,text,html,client=prisma){
 const key=keyFor(tenant,request.id,event);
 // Never replay legacy dispatch claims, even if their outcome was uncertain.
 await client.$executeRaw`WITH claimed AS (
 INSERT INTO public."MarketplaceStoreEmailDispatch" ("tenantId","requestId","eventKey") VALUES (${tenant},${request.id},${event}) ON CONFLICT DO NOTHING RETURNING "eventKey")
 INSERT INTO public."MarketplaceBuyerEmailQueue" ("id","tenantId","requestId","customerId","eventKey","recipient","subject","bodyText","bodyHtml") SELECT ${key},${tenant},${request.id},${request.marketplaceCustomerId},${event},${to},${subject},${text},${html} FROM claimed`;
}
async function runOnce(){
 // An expired lease is recoverable only inside a conservative provider idempotency window.
 await prisma.$executeRaw`WITH expired AS (UPDATE public."MarketplaceBuyerEmailQueue" SET "state"='REVIEW',"recipient"=NULL,"subject"=NULL,"bodyText"=NULL,"bodyHtml"=NULL,"lease"=NULL,"leaseUntil"=NULL WHERE "state" IN ('PENDING','SENDING') AND ("createdAt" < now()-interval '20 hours' OR "attempts">=8) AND ("state"='PENDING' OR "leaseUntil" < now()) RETURNING "tenantId","requestId","eventKey") UPDATE public."MarketplaceStoreEmailDispatch" d SET "state"='FAILED',"updatedAt"=CURRENT_TIMESTAMP FROM expired e WHERE d."tenantId"=e."tenantId" AND d."requestId"=e."requestId" AND d."eventKey"=e."eventKey"`;
 const lease=crypto.randomUUID();
 const rows=await prisma.$queryRaw`WITH next AS (SELECT "id" FROM public."MarketplaceBuyerEmailQueue" WHERE "createdAt">now()-interval '20 hours' AND "attempts"<8 AND (("state"='PENDING' AND "nextAt"<=now()) OR ("state"='SENDING' AND "leaseUntil"<now())) ORDER BY "nextAt" FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE public."MarketplaceBuyerEmailQueue" q SET "state"='SENDING',"lease"=${lease},"leaseUntil"=now()+interval '5 minutes',"attempts"=q."attempts"+1 FROM next WHERE q."id"=next."id" RETURNING q.*`;
 const q=rows[0];if(!q)return false;
 let state='REVIEW';
 try {
 const buyer=await prisma.marketplaceCustomer.findUnique({where:{id:q.customerId},select:{email:true,emailVerifiedAt:true,status:true}});
 const request=await prisma.marketplaceRequest.findFirst({where:{id:q.requestId,tenantId:q.tenantId,marketplaceCustomerId:q.customerId},select:{id:true,customerEmail:true}});
 const prefs=await prisma.$queryRaw`SELECT "orderUpdates" FROM public."MarketplaceBuyerPreference" WHERE "customerId"=${q.customerId}`;
 if(!request||buyer?.status!=='ACTIVE'||!buyer.emailVerifiedAt||buyer.email!==q.recipient||(request.customerEmail&&request.customerEmail.toLowerCase()!==q.recipient.toLowerCase())||prefs[0]?.orderUpdates===false)state='SUPPRESSED';
 else {
 const result=await sendEmailMessage({to:q.recipient,subject:q.subject,text:q.bodyText,html:q.bodyHtml,category:'BUYER_ORDER',idempotencyKey:q.id,entityRef:`mp07-${q.requestId}-${q.eventKey}`});
 if(result?.sent===true&&result.provider==='RESEND'&&result.messageId)state='SENT';
 else if(result?.retryable&&q.attempts<8)state='PENDING';
 }
 }catch(_){if(q.attempts<8)state='PENDING';}
 const delay=Math.min(1800,30*2**(q.attempts-1));
 await prisma.$transaction(async tx=>{
 const count=await tx.$executeRaw`UPDATE public."MarketplaceBuyerEmailQueue" SET "state"=${state},"lease"=NULL,"leaseUntil"=NULL,"nextAt"=now()+(${delay}::int*interval '1 second'),"recipient"=CASE WHEN ${state}='PENDING' THEN "recipient" ELSE NULL END,"subject"=CASE WHEN ${state}='PENDING' THEN "subject" ELSE NULL END,"bodyText"=CASE WHEN ${state}='PENDING' THEN "bodyText" ELSE NULL END,"bodyHtml"=CASE WHEN ${state}='PENDING' THEN "bodyHtml" ELSE NULL END WHERE "id"=${q.id} AND "lease"=${lease}`;
 if(count===1&&state!=='PENDING')await tx.$executeRaw`UPDATE public."MarketplaceStoreEmailDispatch" SET "state"=${state==='SENT'?'SENT':'FAILED'},"updatedAt"=CURRENT_TIMESTAMP WHERE "tenantId"=${q.tenantId} AND "requestId"=${q.requestId} AND "eventKey"=${q.eventKey}`;
 });return true;
}
let timer=null,active=null;
function start(){if(process.env.MARKETPLACE_BUYER_EMAIL_WORKER!=='true'||timer)return;const tick=()=>{if(!active)active=runOnce().catch(()=>console.warn('Buyer email worker unavailable')).finally(()=>{active=null;});};timer=setInterval(tick,5000);timer.unref();tick();}
async function stop(){if(timer)clearInterval(timer);timer=null;await active;}
module.exports={enqueue,runOnce,start,stop,keyFor};
