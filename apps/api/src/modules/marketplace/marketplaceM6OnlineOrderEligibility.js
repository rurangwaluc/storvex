'use strict';
/** M6 online checkout eligibility boundary. NOT AN HTTP ROUTE; REVIEW ONLY.
 * Caller MUST load the order/lines/reservations from trusted server-side DB,
 * never from the browser. Final approval MUST be independently enforced in
 * restricted PostgreSQL custody function before provider authorization.
 */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ONLINE='FLUTTERWAVE_ONLINE';
function deny(code){throw Object.assign(new Error(code),{code,status:409});}
function eligible({order,buyerId}={}){
 if(!order || !UUID.test(order.id||'') || !UUID.test(order.tenantId||'') ||
    !UUID.test(buyerId||'') || order.marketplaceCustomerId!==buyerId)
    deny('M6_ONLINE_ORDER_OWNERSHIP_DENIED');
 if(order.status!=='CONFIRMED'||!order.confirmedAt||order.cancelledAt||order.completedAt)
    deny('M6_ONLINE_ORDER_NOT_CONFIRMED');
 if(order.paymentMethod!==ONLINE)
    deny('M6_ONLINE_PAYMENT_METHOD_DENIED');
 if(order.currency!=='RWF'||!Number.isSafeInteger(order.subtotal)||order.subtotal<0||
    !Number.isSafeInteger(order.deliveryFee)||order.deliveryFee<0||
    !Number.isSafeInteger(order.total)||order.total<=0||
    order.total!==order.subtotal+order.deliveryFee)
    deny('M6_ONLINE_AMOUNT_NOT_EXACT');
 if(!UUID.test(order.fulfilmentBranchId||'') || !Array.isArray(order.items)||!order.items.length||
    !Array.isArray(order.reservations)) deny('M6_ONLINE_RESERVATIONS_MISSING');
 const lines=new Map();
 for(const i of order.items){
  if(!UUID.test(i.id||'')||!UUID.test(i.productId||'')||!Number.isSafeInteger(i.quantity)||i.quantity<=0||lines.has(i.id))
   deny('M6_ONLINE_LINE_INVALID');
  if(i.productTenantId!==order.tenantId)deny('M6_ONLINE_PRODUCT_TENANT_DENIED');
  lines.set(i.id,{productId:i.productId,quantity:i.quantity,reserved:0,count:0});
 }
 for(const r of order.reservations){
  const line=lines.get(r.requestItemId);
  if(!line||r.tenantId!==order.tenantId||r.requestId!==order.id||
     r.productId!==line.productId||r.branchId!==order.fulfilmentBranchId||
     !Number.isSafeInteger(r.quantity)||r.quantity<=0||r.releasedAt||r.completedAt)
    deny('M6_ONLINE_RESERVATION_DENIED');
  line.reserved+=r.quantity;line.count++;
  if(!Number.isSafeInteger(line.reserved))deny('M6_ONLINE_RESERVATION_OVERFLOW');
 }
 for(const line of lines.values())if(!line.count||line.reserved!==line.quantity)
   deny('M6_ONLINE_RESERVATION_QUANTITY_DENIED');
 return Object.freeze({orderId:order.id,tenantId:order.tenantId,buyerId,amount:String(order.total),currency:'RWF',paymentMethod:ONLINE});
}
function createReviewHandoff({env={},loadVerifiedOrder,reserveCustody}={}){
 if(!['test','development'].includes(env.NODE_ENV)||env.STORVEX_M6_ONLINE_HANDOFF_REVIEW_ENABLED!=='true'||
   env.STORVEX_M6_LIVE_PILOT_ENABLED==='true'||env.FLUTTERWAVE_LIVE_ENABLED==='true')
   deny('M6_ONLINE_HANDOFF_DISABLED');
 if(typeof loadVerifiedOrder!=='function'||typeof reserveCustody!=='function')deny('M6_ONLINE_HANDOFF_DEPENDENCIES_REQUIRED');
 return async function reviewOnly({buyerId,orderId,sessionHandle,idempotencyKey}={}){
  if(!UUID.test(buyerId||'')||!UUID.test(orderId||'')||!sessionHandle||!idempotencyKey)
   deny('M6_ONLINE_HANDOFF_INVALID_INPUT');
  const order=await loadVerifiedOrder(orderId);
  const approved=eligible({order,buyerId});
  const result=await reserveCustody({buyerId,orderId,sessionHandle,idempotencyKey});
  if(result?.orderId!==approved.orderId||result?.tenantId!==approved.tenantId||
     result?.amount!==approved.amount||result?.currency!=='RWF'||
     result?.providerCheckoutAuthorized!==false||result?.payoutAuthorized!==false||
     result?.financialReleaseAuthorized!==false)
    deny('M6_ONLINE_CUSTODY_RESULT_DENIED');
  return Object.freeze(result);
 };
}
module.exports=Object.freeze({eligible,createReviewHandoff,ONLINE});
