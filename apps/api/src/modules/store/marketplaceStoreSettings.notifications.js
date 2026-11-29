'use strict';
const prisma=require('../../config/database');
const {sendEmailMessage}=require('../notifications');
const {buildBuyerOrderEmail}=require('../notifications/buyerOrderEmail');
const settings=require('./marketplaceStoreSettings.service');
const queue=require('./marketplaceBuyerEmailQueue');
const STATUS=Object.freeze({REQUESTED:'Order received',CONFIRMED:'Order confirmed',PREPARING:'Order is being prepared',READY_FOR_PICKUP:'Order ready for pickup',OUT_FOR_DELIVERY:'Order out for delivery',COMPLETED:'Order completed',CANCELLED:'Order cancelled',REJECTED:'Order not accepted',DELIVERY_FAILED:'Delivery needs attention'});
async function deliver(tenantId,request,eventKey,to,subject,text,html=null) {
  // Only one sender may claim a committed request event. Do not retry an uncertain provider result blindly.
  const rows=await prisma.$queryRaw`INSERT INTO public."MarketplaceStoreEmailDispatch" ("tenantId","requestId","eventKey") VALUES (${tenantId},${request.id},${eventKey}) ON CONFLICT DO NOTHING RETURNING "eventKey"`;
  if(!rows.length)return;
  let sent=false;
  try {
    const key=require('node:crypto').createHash('sha256').update(JSON.stringify([tenantId,request.id,eventKey])).digest('hex');
    for(let attempt=0;attempt<(html?3:1);attempt++) {
      if(html){
        const buyer=await prisma.marketplaceCustomer.findUnique({where:{id:request.marketplaceCustomerId},select:{email:true,emailVerifiedAt:true,status:true}});
        if(buyer?.status!=='ACTIVE'||!buyer.emailVerifiedAt||buyer.email!==to)break;
        const available=await prisma.$queryRaw`SELECT to_regclass('public."MarketplaceBuyerPreference"') IS NOT NULL AS present`;
        if(available[0]?.present){const prefs=await prisma.$queryRaw`SELECT "orderUpdates" FROM public."MarketplaceBuyerPreference" WHERE "customerId"=${request.marketplaceCustomerId}`;if(prefs[0]?.orderUpdates===false)break;}
        else if(!(await settings.read(tenantId)).configuration.customerOrderEmail)break;
      }
      const result=await sendEmailMessage({to,subject,text,...(html?{html,category:'BUYER_ORDER',idempotencyKey:key}:{}),entityRef:`mp07-${request.id}-${eventKey}`});
      sent=result?.sent===true;
      if(sent||!result?.retryable||attempt===2)break;
      await new Promise(resolve=>setTimeout(resolve,1000*2**attempt));
    }
  }catch(_){/* Non-financial email failure must not roll back an order. */}
  await prisma.$executeRaw`UPDATE public."MarketplaceStoreEmailDispatch" SET "state"=${sent?'SENT':'FAILED'},"updatedAt"=CURRENT_TIMESTAMP WHERE "tenantId"=${tenantId} AND "requestId"=${request.id} AND "eventKey"=${eventKey}`;
}
async function notifyCommittedRequest(tenantId,requestId,expectedStatus,{newOrder=false}={}) {
  try {
    if(!tenantId||!requestId||!STATUS[expectedStatus]||!(await settings.available()))return;
    const {configuration}=await settings.read(tenantId);
    const request=await prisma.marketplaceRequest.findFirst({where:{id:requestId,tenantId,status:expectedStatus},select:{id:true,requestNumber:true,marketplaceCustomerId:true,customerEmail:true,sellerNameSnapshot:true,preferredContact:true}});
    if(!request)return;
    if(newOrder&&configuration.ownerOrderEmail){
      const tenant=await prisma.tenant.findUnique({where:{id:tenantId},select:{email:true}});
      if(tenant?.email)await deliver(tenantId,request,'OWNER_NEW',tenant.email,`New Marketplace order ${request.requestNumber}`,`A new order request has arrived. Open STORVEX Marketplace Orders to review ${request.requestNumber}.`);
    }
    if(request.marketplaceCustomerId){
      const customer=await prisma.marketplaceCustomer.findUnique({where:{id:request.marketplaceCustomerId},select:{email:true,emailVerifiedAt:true,status:true,name:true}});
      if(customer?.status==='ACTIVE'&&customer.emailVerifiedAt&&customer.email&&(!request.customerEmail||request.customerEmail.toLowerCase()===customer.email.toLowerCase())){
        const available=await prisma.$queryRaw`SELECT to_regclass('public."MarketplaceBuyerPreference"') IS NOT NULL AS present`;
        // On older isolated schemas preserve the original seller setting.
        if(!available[0]?.present){if(!configuration.customerOrderEmail)return;}
        else {
          const prefs=await prisma.$queryRaw`SELECT "orderUpdates" FROM public."MarketplaceBuyerPreference" WHERE "customerId"=${request.marketplaceCustomerId}`;
          if(prefs[0]?.orderUpdates===false)return;
        }
        // Explicit email checkout already sends its own confirmation.
        if(expectedStatus==='REQUESTED'&&request.preferredContact==='EMAIL'&&request.customerEmail)return;
        const mail=buildBuyerOrderEmail({status:expectedStatus,orderNumber:request.requestNumber,store:request.sellerNameSnapshot,buyerName:customer.name,orderId:request.id});
        let eventKey=`BUYER_${expectedStatus}`;
        if(process.env.MARKETPLACE_ORDER_RECOVERY_ENABLED==='true'){
          const latest=await prisma.$queryRaw`SELECT "id" FROM public."MarketplaceOrderRecoveryEvent" WHERE "tenantId"=${tenantId} AND "requestId"=${requestId} AND "kind"='REOPENED' ORDER BY "createdAt" DESC,"id" DESC LIMIT 1`;
          if(latest[0])eventKey+=`_${latest[0].id}`;
        }
        if(process.env.MARKETPLACE_BUYER_EMAIL_WORKER==='true') await queue.enqueue(tenantId,request,eventKey,customer.email,mail.subject,mail.text,mail.html); else await deliver(tenantId,request,eventKey,customer.email,mail.subject,mail.text,mail.html);
      }
    }
  }catch(_){console.warn('Marketplace settings email dispatch unavailable');}
}

async function enqueueReopening(tx,tenantId,requestId,eventId){
 if(process.env.MARKETPLACE_BUYER_EMAIL_WORKER!=='true')throw Error('Durable buyer notifications are not enabled');
 const request=await tx.marketplaceRequest.findFirst({where:{id:requestId,tenantId,status:'REQUESTED'},select:{id:true,requestNumber:true,marketplaceCustomerId:true,customerEmail:true,sellerNameSnapshot:true}});
 if(!request?.marketplaceCustomerId)return;
 const buyer=await tx.marketplaceCustomer.findUnique({where:{id:request.marketplaceCustomerId},select:{email:true,emailVerifiedAt:true,status:true,name:true}});
 if(buyer?.status!=='ACTIVE'||!buyer.emailVerifiedAt||!buyer.email||(request.customerEmail&&request.customerEmail.toLowerCase()!==buyer.email.toLowerCase()))return;
 const prefs=await tx.$queryRaw`SELECT "orderUpdates" FROM public."MarketplaceBuyerPreference" WHERE "customerId"=${request.marketplaceCustomerId}`;
 if(prefs[0]?.orderUpdates===false)return;
 const mail=buildBuyerOrderEmail({status:'REOPENED',orderNumber:request.requestNumber,store:request.sellerNameSnapshot,buyerName:buyer.name,orderId:request.id});
 await queue.enqueue(tenantId,request,`BUYER_REOPENED_${eventId}`,buyer.email,mail.subject,mail.text,mail.html,tx);
}

module.exports={notifyCommittedRequest,enqueueReopening};
