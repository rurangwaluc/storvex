'use strict';
const crypto=require('node:crypto');
const prisma=require('../../config/database');
const core=require('./marketplace.customer.otp.core');
const {Resend}=require('resend');
const {createPersonalDataPdf}=require('./marketplace.customer.exportPdf');
const prefix='BA07_EXPORT_V1:';
const hash=(id,context,code)=>crypto.createHmac('sha256',core.strongSecret(process.env.RETAIL_EMAIL_LOGIN_PEPPER)).update(JSON.stringify([prefix,id,context,code])).digest('hex');
const lock=(tx,id)=>tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${prefix+id},0))) x`;
async function identity(tx,req){
 const c=await tx.marketplaceCustomer.findFirst({where:{id:req.marketplaceCustomer.id,status:'ACTIVE'},select:{id:true,name:true,email:true,phone:true,countryCode:true,emailVerifiedAt:true,phoneVerifiedAt:true,createdAt:true,updatedAt:true}});
 const s=await tx.marketplaceCustomerSession.findFirst({where:{id:req.marketplaceCustomerSession.id,customerId:req.marketplaceCustomer.id,isRevoked:false,expiresAt:{gt:new Date()}},select:{id:true}});
 return c?.emailVerifiedAt&&s?{c,context:JSON.stringify([s.id,c.email,c.emailVerifiedAt.toISOString()])}:null;
}
async function exportData(tx,c){
 const [orders,reviews,comments,prefs,sessions,requests]=await Promise.all([
 tx.marketplaceRequest.findMany({where:{marketplaceCustomerId:c.id},select:{requestNumber:true,status:true,fulfilmentMethod:true,paymentMethod:true,customerName:true,customerPhone:true,customerEmail:true,deliveryAddress:true,deliveryArea:true,deliveryLocality:true,deliveryDistrict:true,deliverySector:true,customerNote:true,currency:true,subtotal:true,deliveryFee:true,total:true,sellerNameSnapshot:true,submittedAt:true,items:{select:{productTitleSnapshot:true,quantity:true,unitPrice:true,lineTotal:true}}}}),
 tx.marketplaceProductReview.findMany({where:{customerId:c.id},select:{productId:true,rating:true,body:true,status:true,createdAt:true,updatedAt:true}}),
 tx.marketplaceProductComment.findMany({where:{customerId:c.id},select:{productId:true,body:true,status:true,createdAt:true,updatedAt:true}}),
 tx.$queryRaw`SELECT "orderUpdates","offers","updatedAt" FROM "MarketplaceBuyerPreference" WHERE "customerId"=${c.id}`,
 tx.marketplaceCustomerSession.findMany({where:{customerId:c.id},select:{userAgent:true,createdAt:true,lastSeenAt:true,expiresAt:true,isRevoked:true}}),
 tx.$queryRaw`SELECT "id","kind","status","createdAt" FROM "MarketplaceBuyerPrivacyRequest" WHERE "customerId"=${c.id}`
 ]);
 return {formatVersion:1,generatedAt:new Date().toISOString(),scope:'Buyer profile, account-linked orders, reviews, comments, preferences, sessions and privacy requests. Browser-local saved items and other records outside these sources are not included.',profile:c,orders,reviews,comments,preferences:prefs[0]||{orderUpdates:true,offers:false},sessions,privacyRequests:requests};
}
async function handle(req,res){
 const {action,id,code,format='pdf'}=req.body||{}; const customerId=req.marketplaceCustomer.id;
 if(format!=='pdf')return res.status(400).json({message:'This download is available as a PDF.'});
 if(action==='START'){
  if(!process.env.RESEND_API_KEY||!process.env.RESEND_FROM)return res.status(503).json({message:'Email verification unavailable.'});
  const challenge=crypto.randomUUID(),otp=String(crypto.randomInt(0,1000000)).padStart(6,'0');
  const created=await prisma.$transaction(async tx=>{
   await lock(tx,customerId); const owner=await identity(tx,req);if(!owner)return {status:403};
   const recent=await tx.marketplaceCustomerVerification.findMany({where:{customerId,codeHash:{startsWith:prefix},createdAt:{gte:new Date(Date.now()-900000)}},orderBy:{createdAt:'desc'},take:5});
   if(recent.length>=5||(recent[0]&&Date.now()-recent[0].createdAt.getTime()<60000))return {status:429};
   await tx.marketplaceCustomerVerification.updateMany({where:{customerId,codeHash:{startsWith:prefix},verifiedAt:null},data:{expiresAt:new Date()}});
   await tx.marketplaceCustomerVerification.create({data:{id:challenge,customerId,channel:'EMAIL',target:owner.context,codeHash:prefix+'pending',expiresAt:new Date(Date.now()+600000)}});
   return {owner};
  });
  if(!created.owner)return res.status(created.status).json({message:created.status===429?'Wait before requesting another code.':'Verified email and active session required.'});
  try{
   const result=await new Resend(process.env.RESEND_API_KEY).emails.send({from:process.env.RESEND_FROM,to:created.owner.c.email,subject:'Verify your STORVEX data export',text:`Your data export verification code is ${otp}. It expires in 10 minutes. Do not share it.`});
   if(result.error||!result.data?.id)throw Error('delivery');
   const updated=await prisma.marketplaceCustomerVerification.updateMany({where:{id:challenge,customerId,codeHash:prefix+'pending',expiresAt:{gt:new Date()}},data:{codeHash:prefix+hash(challenge,created.owner.context,otp)}});if(updated.count!==1)throw Error('superseded');
  }catch{await prisma.marketplaceCustomerVerification.updateMany({where:{id:challenge,customerId},data:{expiresAt:new Date()}});return res.status(503).json({message:'Could not send verification code.'});}
  const email=created.owner.c.email;const at=email.lastIndexOf('@');
  return res.json({challengeId:challenge,resendAfterSeconds:60,maskedEmail:at>0?email.slice(0,1)+'***'+email.slice(at):'your registered email'});
 }
 if(action!=='VERIFY'||typeof id!=='string'||!/^[a-f0-9-]{36}$/i.test(id)||typeof code!=='string'||!/^\d{6}$/.test(code))return res.status(400).json({message:'Enter the six-digit verification code.'});
 const result=await prisma.$transaction(async tx=>{
  await lock(tx,customerId);const owner=await identity(tx,req);if(!owner)return null;
  const r=await tx.marketplaceCustomerVerification.findFirst({where:{id,customerId,codeHash:{startsWith:prefix}}});
  if(!r||r.target!==owner.context||r.verifiedAt||r.expiresAt<=new Date()||r.attempts>=5)return null;
  await tx.marketplaceCustomerVerification.update({where:{id},data:{attempts:{increment:1}}});
  const actual=r.codeHash.slice(prefix.length),expected=hash(id,owner.context,code);
  if(!/^[a-f0-9]{64}$/.test(actual)||!crypto.timingSafeEqual(Buffer.from(actual,'hex'),Buffer.from(expected,'hex')))return null;
  const data=await exportData(tx,owner.c);
  // Generate before marking the verification consumed. A renderer error rolls back the transaction.
  const payload={file:{format:'pdf',encoding:'base64',content:(await createPersonalDataPdf(data)).toString('base64')}};
  const requestId=crypto.randomUUID();
  await tx.$executeRaw`UPDATE "MarketplaceBuyerPrivacyRequest" SET "status"='COMPLETED' WHERE "customerId"=${customerId} AND "kind"='EXPORT' AND "status"='PENDING'`;
  await tx.$executeRaw`INSERT INTO "MarketplaceBuyerPrivacyRequest" ("id","customerId","kind","status") VALUES (${requestId},${customerId},'EXPORT','COMPLETED')`;
  await tx.marketplaceCustomerVerification.update({where:{id},data:{verifiedAt:new Date()}});
  return {...payload,request:{id:requestId,kind:'EXPORT',status:'COMPLETED',createdAt:new Date()}};
 },{timeout:30000});
 if(!result)return res.status(400).json({message:'Code invalid, expired or already used.'});
 return res.json(result);
}
module.exports={handle};
