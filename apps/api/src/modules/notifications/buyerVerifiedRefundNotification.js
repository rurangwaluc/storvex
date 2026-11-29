"use strict";
const {buildBuyerRefundEmail}=require('./buyerRefundEmail');
// Internal only. Not a route or an independent source of financial authority.
async function enqueueCommittedRefund({result:r,expected:e,review:v},{db,enqueue}={}){
 if(process.env.MARKETPLACE_VERIFIED_REFUND_EMAIL_ENABLED!=='true'||process.env.MARKETPLACE_BUYER_EMAIL_WORKER!=='true')return {queued:false};
 if(!r||!e||!v||r.kind!=='REFUND'||r.custodyPersisted!==true||r.journalPosted!==true||r.releaseAuthorized!==false||r.payoutAuthorized!==false||e.kind!=='REFUND'||v.kind!=='REFUND'||e.commissionRateBps!==300||e.policyStatus!=='APPROVED'||e.currency!=='RWF'||v.currency!=='RWF'||v.provider!=='FLUTTERWAVE'||v.verificationMethod!=='PROVIDER_REQUERY'||v.providerStatus!=='SUCCEEDED'||v.releaseAuthorized!==false||v.postingAuthorized!==false||r.tenantId!==e.tenantId||r.tenantId!==v.tenantId||r.recordId!==e.recordId||r.recordId!==e.refundId||r.recordId!==v.recordId||v.providerRefundId!==e.providerRefundId||v.providerTransactionId!==e.providerTransactionId||v.amount!==e.amount||!/^\d{1,19}$/.test(e.amount)||! /^[0-9a-f]{64}$/.test(v.payloadSha256||''))throw Error('REFUND_NOTIFICATION_EVIDENCE_DENIED');
 db=db||require('../../config/database');
 enqueue=enqueue||require('../store/marketplaceBuyerEmailQueue').enqueue;
 return db.$transaction(async tx=>{
 const rows=await tx.$queryRaw`SELECT o.id,o."requestNumber",o."marketplaceCustomerId",o."customerEmail",c.email,c.name,c.status AS "buyerStatus",c."emailVerifiedAt",p."orderUpdates"
 FROM public."MarketplaceRefund" f
 JOIN public."MarketplaceVerifiedTransaction" t ON t.id=f."transactionId" AND t."tenantId"=f."tenantId"
 JOIN public."MarketplacePaymentIntent" i ON i.id=t."intentId" AND i."tenantId"=t."tenantId"
 JOIN public."MarketplaceRequest" o ON o.id=i."requestId" AND o."tenantId"=i."tenantId"
 JOIN public."MarketplaceCustomer" c ON c.id=o."marketplaceCustomerId"
 LEFT JOIN public."MarketplaceBuyerPreference" p ON p."customerId"=c.id
 WHERE f.id=${e.refundId} AND f."tenantId"=${e.tenantId} AND f."transactionId"=${e.transactionId} AND f."providerRefundId"=${e.providerRefundId} AND f.amount=${BigInt(e.amount)} AND f.currency='RWF' AND f.status='SUCCEEDED' AND f."completedAt" IS NOT NULL AND t.provider='FLUTTERWAVE' AND t."providerTransactionId"=${e.providerTransactionId} AND t.currency='RWF'`;
 if(rows.length!==1)throw Error('REFUND_NOTIFICATION_COMMITTED_RECORD_UNAVAILABLE');
 const o=rows[0];
 if(o.buyerStatus!=='ACTIVE'||!o.emailVerifiedAt||!o.email||(o.customerEmail&&o.customerEmail.toLowerCase()!==o.email.toLowerCase())||o.orderUpdates===false)return {queued:false,suppressed:true};
 const mail=buildBuyerRefundEmail({orderId:o.id,orderNumber:o.requestNumber,buyerName:o.name,amount:e.amount,currency:e.currency});
 await enqueue(e.tenantId,o,'BUYER_REFUND_'+e.refundId,o.email,mail.subject,mail.text,mail.html,tx);
 return {queued:true};
 });
}
module.exports={enqueueCommittedRefund};
