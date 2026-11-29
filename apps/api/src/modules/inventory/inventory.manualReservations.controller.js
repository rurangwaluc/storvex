"use strict";
// STORVEX_MANUAL_RESERVATION_V1: manual commitments are separate from marketplace orders.
// Manual releases operate only on a named manual reservation, never marketplace reservations.
const prisma = require("../../config/database");
const { invalidatePublicProductsCache } = require("../marketplace/marketplace.public.cache");

function fail(res, code, status = 400, message = code) {
  return res.status(status).json({ code, message });
}
function actor(req) {
  const userId = req.user?.userId || req.user?.id;
  const tenantId = req.user?.tenantId;
  const branchId = req.user?.activeBranchId || req.user?.branchId || req.branchAccess?.activeBranchId || req.branch?.id;
  if (!tenantId || !userId) return null;
  return { userId, tenantId, branchId, role: String(req.user?.role || "").toUpperCase() };
}
function positiveInt(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 1000000) return null;
  return value;
}
function requestId(value) {
  const s = typeof value === "string" ? value.trim() : "";
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s) ? s : null;
}
async function authorize(req, res) {
  const a = actor(req);
  if (!a) { fail(res,"UNAUTHORIZED",401,"Sign in required"); return null; }
  // Deliberate initial policy: ONLY current tenant OWNER; never platform-admin bypass.
  if (a.role !== "OWNER") { fail(res,"OWNER_REQUIRED",403,"Only the business owner can manage manual reservations"); return null; }
  if (!a.branchId || req.user?.canOperateInActiveBranch === false) {
    fail(res,"ACTIVE_BRANCH_REQUIRED",403,"Select an active branch"); return null;
  }
  if (!req.user?.canViewAllBranches && Array.isArray(req.user?.allowedBranchIds) &&
      req.user.allowedBranchIds.length && !req.user.allowedBranchIds.includes(a.branchId)) {
    fail(res,"BRANCH_ACCESS_DENIED",403,"This branch is not assigned to you");return null;
  }
  const branch = await prisma.branch.findFirst({
    where: {id:a.branchId,tenantId:a.tenantId,status:"ACTIVE"}, select:{id:true}
  });
  if (!branch) { fail(res,"BRANCH_NOT_ACTIVE",403,"Selected branch is not active");return null; }
  const product = await prisma.product.findFirst({where:{id:req.params.id,tenantId:a.tenantId},select:{id:true,isActive:true}});
  if (!product) { fail(res,"PRODUCT_NOT_FOUND",404,"Product not found");return null; }
  if (product.isActive === false) { fail(res,"PRODUCT_INACTIVE",409,"Product is inactive");return null; }
  return a;
}
function dbError(res,e) {
  if (e?.code === "P2010" && /42P01|ManualStockReservation/.test(String(e?.meta?.message || e.message)))
    return fail(res,"RESERVATION_SCHEMA_NOT_READY",503,"Reservation setup has not been completed");
  if (/RESERVATION_NOT_FOUND/.test(String(e?.message))) return fail(res,"RESERVATION_NOT_FOUND",404,"Reservation not found");
  if (/RESERVATION_CONFLICT/.test(String(e?.message))) return fail(res,"RESERVATION_CONFLICT",409,"Reservation changed; refresh and try again");
  if (/NO_AVAILABLE_STOCK/.test(String(e?.message))) return fail(res,"NO_AVAILABLE_STOCK",409,"Not enough unreserved stock");
  if (e?.code === "P2034" || e?.code === "P2028" || /40001|40P01/.test(String(e?.message)))
    return fail(res,"RESERVATION_RETRY",409,"Stock changed; refresh and try again");
  console.error("manual reservation error",e);
  return fail(res,"RESERVATION_ERROR",500,"Unable to manage reservation");
}

async function listManualReservations(req,res) {
  try {
    const a=await authorize(req,res);if(!a)return;
    const rows=await prisma.$queryRaw`
      SELECT "id", "quantity", "releasedQuantity", "reason", "createdAt", "createdById"
      FROM "ManualStockReservation"
      WHERE "tenantId"=${a.tenantId} AND "branchId"=${a.branchId} AND "productId"=${req.params.id}
      ORDER BY "createdAt" DESC LIMIT 100`;
    const stock=await prisma.branchInventory.findFirst({where:{tenantId:a.tenantId,branchId:a.branchId,productId:req.params.id},select:{qtyOnHand:true,qtyReserved:true}});
    return res.json({reservations:rows.map(r=>({...r,availableToRelease:r.quantity-r.releasedQuantity})),
      stock:{onHand:stock?.qtyOnHand||0,reserved:stock?.qtyReserved||0,available:Math.max(0,(stock?.qtyOnHand||0)-(stock?.qtyReserved||0))}});
  } catch(e){return dbError(res,e);}
}
async function reserveManualStock(req,res) {
  try {
    const a=await authorize(req,res);if(!a)return;
    const quantity=positiveInt(req.body?.quantity);
    const reason=typeof req.body?.reason==="string"?req.body.reason.trim():"";
    const key=requestId(req.body?.requestId);
    if(!quantity||reason.length<3||reason.length>300||!key)
      return fail(res,"INVALID_RESERVATION",400,"Enter a quantity, reason, and valid request identifier");
    const result=await prisma.$transaction(async tx=>{
      // Idempotency: create the reservation once, before touching stock.
      const inserted=await tx.$queryRaw`
        INSERT INTO "ManualStockReservation"
        ("tenantId","branchId","productId","quantity","releasedQuantity","reason","createdById","requestId")
        VALUES (${a.tenantId},${a.branchId},${req.params.id},${quantity},0,${reason},${a.userId},${key})
        ON CONFLICT ("tenantId","requestId") DO NOTHING RETURNING "id","quantity","reason"`;
      if(!inserted.length){
        const prior=await tx.$queryRaw`
          SELECT "id","quantity","reason","productId","branchId" FROM "ManualStockReservation"
          WHERE "tenantId"=${a.tenantId} AND "requestId"=${key}`;
        if(!prior.length || prior[0].productId!==req.params.id || prior[0].branchId!==a.branchId || prior[0].quantity!==quantity || prior[0].reason!==reason)
          throw new Error("RESERVATION_CONFLICT");
        return {id:prior[0].id,replayed:true};
      }
      const changed=await tx.$queryRaw`
        UPDATE "BranchInventory" SET "qtyReserved"="qtyReserved"+${quantity},"updatedAt"=NOW()
        WHERE "tenantId"=${a.tenantId} AND "branchId"=${a.branchId} AND "productId"=${req.params.id}
        AND "qtyOnHand">="qtyReserved"+${quantity} AND "qtyReserved">=0
        RETURNING "id"`;
      if(changed.length!==1)throw new Error("NO_AVAILABLE_STOCK");
      await tx.$executeRaw`INSERT INTO "ManualStockReservationEvent"
        ("reservationId","tenantId","branchId","productId","kind","quantity","actorId","requestId")
        VALUES (${inserted[0].id},${a.tenantId},${a.branchId},${req.params.id},'RESERVE',${quantity},${a.userId},${key})`;
      return {id:inserted[0].id,replayed:false};
    },{maxWait:10000,timeout:20000,isolationLevel:"Serializable"});
    await invalidatePublicProductsCache();
    return res.status(result.replayed?200:201).json({message:"Stock reserved",...result});
  }catch(e){return dbError(res,e);}
}
async function releaseManualStock(req,res) {
  try {
    const a=await authorize(req,res);if(!a)return;
    const quantity=positiveInt(req.body?.quantity);
    const key=requestId(req.body?.requestId);
    if(!quantity||!key)return fail(res,"INVALID_RELEASE",400,"Enter the quantity and request identifier");
    const reservationId=String(req.params.reservationId||"");
    const result=await prisma.$transaction(async tx=>{
      const rows=await tx.$queryRaw`
        SELECT "id","quantity","releasedQuantity" FROM "ManualStockReservation"
        WHERE "id"=${reservationId} AND "tenantId"=${a.tenantId}
          AND "branchId"=${a.branchId} AND "productId"=${req.params.id}
        FOR UPDATE`;
      if(!rows.length)throw new Error("RESERVATION_NOT_FOUND");
      const prior=await tx.$queryRaw`
        SELECT "id","kind","quantity","reservationId" FROM "ManualStockReservationEvent"
        WHERE "tenantId"=${a.tenantId} AND "requestId"=${key}`;
      if(prior.length){
        if(prior[0].kind!=="RELEASE"||prior[0].reservationId!==reservationId||prior[0].quantity!==quantity)throw new Error("RESERVATION_CONFLICT");
        return {replayed:true};
      }
      if(rows[0].quantity-rows[0].releasedQuantity<quantity)throw new Error("RESERVATION_CONFLICT");
      const updated=await tx.$queryRaw`
        UPDATE "BranchInventory" SET "qtyReserved"="qtyReserved"-${quantity},"updatedAt"=NOW()
        WHERE "tenantId"=${a.tenantId} AND "branchId"=${a.branchId} AND "productId"=${req.params.id}
        AND "qtyReserved">=${quantity} RETURNING "id"`;
      if(updated.length!==1)throw new Error("RESERVATION_CONFLICT");
      await tx.$executeRaw`
        UPDATE "ManualStockReservation" SET "releasedQuantity"="releasedQuantity"+${quantity}
        WHERE "id"=${reservationId} AND "tenantId"=${a.tenantId}`;
      await tx.$executeRaw`INSERT INTO "ManualStockReservationEvent"
        ("reservationId","tenantId","branchId","productId","kind","quantity","actorId","requestId")
        VALUES (${reservationId},${a.tenantId},${a.branchId},${req.params.id},'RELEASE',${quantity},${a.userId},${key})`;
      return {replayed:false};
    },{maxWait:10000,timeout:20000,isolationLevel:"Serializable"});
    await invalidatePublicProductsCache();
    return res.status(200).json({message:"Stock released",...result});
  }catch(e){return dbError(res,e);}
}
module.exports={listManualReservations,reserveManualStock,releaseManualStock};
