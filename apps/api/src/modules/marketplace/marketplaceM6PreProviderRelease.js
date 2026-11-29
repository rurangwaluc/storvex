"use strict";
// Acceptance only: freshly created order in the SAME uncommitted transaction.
// Never use this to release committed orders or orders exposed to a provider.
async function provePreProviderRelease({tx, order, buyerId, tenantId, before, snapshotArgs, release, deny}) {
  if (!order || order.tenantId !== tenantId || order.marketplaceCustomerId !== buyerId ||
      order.status !== "CONFIRMED" || order.paymentMethod !== "FLUTTERWAVE_ONLINE" ||
      !String(order.clientRequestId || "").startsWith("m6-pickup-") || !before?.length)
    deny("M6_RELEASE_SCOPE_DENIED", 403);
  const active = await tx.marketplaceRequestReservation.findMany({where:{tenantId,requestId:order.id,releasedAt:null,completedAt:null}});
  if (!active.length || active.some(r=>r.branchId!==order.fulfilmentBranchId || !Number.isSafeInteger(r.quantity) || r.quantity<=0))
    deny("M6_RELEASE_SCOPE_DENIED", 409);
  await release({tx,tenantId,requestId:order.id});
  const rows = await tx.marketplaceRequestReservation.findMany({where:{tenantId,requestId:order.id}});
  if (rows.length!==active.length || active.some(a=>!rows.some(r=>r.id===a.id && r.releasedAt && !r.completedAt)))
    deny("M6_RELEASE_ROWS_NOT_VERIFIED",500);
  const inventory=await tx.branchInventory.findMany(snapshotArgs);
  if(JSON.stringify(inventory)!==JSON.stringify(before))deny("M6_RELEASE_INVENTORY_NOT_VERIFIED",500);
  const changed=await tx.marketplaceRequest.updateMany({where:{id:order.id,tenantId,marketplaceCustomerId:buyerId,status:"CONFIRMED",paymentMethod:"FLUTTERWAVE_ONLINE"},data:{status:"CANCELLED",cancelledAt:new Date()}});
  if(changed.count!==1)deny("M6_RELEASE_CANCEL_NOT_VERIFIED",500);
  return true;
}
module.exports={provePreProviderRelease};
