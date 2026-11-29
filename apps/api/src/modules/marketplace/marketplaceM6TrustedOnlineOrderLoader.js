'use strict';
/** Read-only Prisma snapshot for the existing M6 eligibility validator.
 * Review-only: no HTTP route, payments, or authority claims.
 * Buyer identity must come from a verified server session, NOT the request body.
 * SQL financial authority remains a separate prerequisite.
 */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function deny(code){throw Object.assign(new Error(code),{code,status:403});}
function createTrustedOnlineOrderLoader({prisma,env={}}={}){
 if(env.STORVEX_M6_ONLINE_LOADER_REVIEW_ENABLED!=='true'||
    !['test','development'].includes(env.NODE_ENV)||
    env.FLUTTERWAVE_LIVE_ENABLED==='true'||env.STORVEX_M6_LIVE_PILOT_ENABLED==='true')
   deny('M6_ONLINE_LOADER_DISABLED');
 if(!prisma||typeof prisma.$transaction!=='function')deny('M6_ONLINE_LOADER_DB_REQUIRED');
 return async function loadVerifiedOrder({orderId,buyerId}={}){
  if(!UUID.test(orderId||'')||!UUID.test(buyerId||''))deny('M6_ONLINE_LOADER_IDENTITY_DENIED');
  return prisma.$transaction(async tx=>{
   const order=await tx.marketplaceRequest.findUnique({
    where:{id:orderId},include:{items:{include:{product:{select:{tenantId:true}}}}}
   });
   if(!order||order.marketplaceCustomerId!==buyerId)deny('M6_ONLINE_LOADER_OWNERSHIP_DENIED');
   const reservations=await tx.marketplaceRequestReservation.findMany({
    where:{requestId:orderId,tenantId:order.tenantId}
   });
   // Never accept customer-supplied payment data. Loader only maps DB fields.
   const snapshot={...order,items:order.items.map(i=>({
    id:i.id,productId:i.productId,productTenantId:i.product?.tenantId,quantity:i.quantity
   })),reservations:reservations.map(r=>({
    tenantId:r.tenantId,requestId:r.requestId,requestItemId:r.requestItemId,
    productId:r.productId,branchId:r.branchId,quantity:r.quantity,
    releasedAt:r.releasedAt,completedAt:r.completedAt
   }))};
   // Delegate all acceptance conditions to existing eligible() validator;
   // loader itself makes no financial authorization decision.
   return snapshot;
  },{isolationLevel:'Serializable',maxWait:3000,timeout:10000});
 };
}
module.exports=Object.freeze({createTrustedOnlineOrderLoader});
