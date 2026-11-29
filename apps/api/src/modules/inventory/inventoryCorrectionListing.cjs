"use strict";
// C03: single snapshot, SQL-side pagination of scoped current and legacy records.
function pagination(query={}) {
  const size=query.pageSize===undefined?10:Number(query.pageSize);
  const offset=query.offset===undefined?0:Number(query.offset);
  if (![5,10].includes(size) || !Number.isSafeInteger(offset) || offset<0 || offset%size!==0) {
    throw new Error("INVALID_CORRECTION_OFFSET");
  }
  return {size,offset};
}
async function listPage(tx,{scope,canViewCosts,status,kind,q,size,offset}) {
  const records=await tx.$queryRaw`
    WITH matching AS (

        SELECT
          'legacy:' || a.id AS id,
          'STOCK_QUANTITY' AS kind,
          'RECORDED' AS status,
          a."productId",
          p.name AS "productName",
          p.category,
          p.brand,
          a."beforeQty"::text AS "beforeValue",
          a."afterQty"::text AS "requestedValue",
          a.reason,
          a.note AS explanation,
          NULL::text AS "decisionNote",
          a."createdAt",
          NULL::timestamp AS "decidedAt",
          a.id AS "stockAdjustmentId",
          actor.name AS "requestedBy",
          NULL::text AS "decidedBy",
          NULL::text AS "evidenceReference",
          NULL::text AS "acquisitionUnitCost",
          true AS "legacyRecord"
        FROM "StockAdjustment" a
        JOIN "Product" p
          ON p.id=a."productId"
          AND p."tenantId"=a."tenantId"
        LEFT JOIN "User" actor
          ON actor.id=a."createdById"
          AND actor."tenantId"=a."tenantId"
        WHERE a."tenantId"=${scope.tenantId}
          AND a."branchId"=${scope.branchId}
          AND a.type::text='CORRECTION'
          AND NOT EXISTS (
            SELECT 1
            FROM "InventoryCorrectionRequest" c
            WHERE c."stockAdjustmentId"=a.id
          )
          AND (${status}='' OR ${status}='RECORDED')
          AND (${kind}='' OR ${kind}='STOCK_QUANTITY')
          AND (
            ${q}=''
            OR position(lower(${q}) in lower(concat_ws(' ',p.name,p.category,p.brand)))>0
          )
      UNION ALL

        SELECT
          c.id,c.kind,c.status,
          c."productId",
          p.name AS "productName",
          p.category,
          p.brand,
          c."beforeValue"::text AS "beforeValue",
          c."requestedValue"::text AS "requestedValue",
          c.reason,c.explanation,
          c."decisionNote",
          c."createdAt",c."decidedAt",
          c."stockAdjustmentId",
          requester.name AS "requestedBy",
          decider.name AS "decidedBy",
          CASE WHEN ${canViewCosts}
            THEN c."evidenceReference"
            ELSE NULL
          END AS "evidenceReference",
          CASE WHEN ${canViewCosts}
            THEN c."acquisitionUnitCost"::text
            ELSE NULL
          END AS "acquisitionUnitCost",
          false AS "legacyRecord"
        FROM "InventoryCorrectionRequest" c
        JOIN "Product" p
          ON p.id=c."productId"
          AND p."tenantId"=c."tenantId"
        JOIN "User" requester
          ON requester.id=c."requestedById"
          AND requester."tenantId"=c."tenantId"
        LEFT JOIN "User" decider
          ON decider.id=c."decidedById"
          AND decider."tenantId"=c."tenantId"
        WHERE c."tenantId"=${scope.tenantId}
          AND c."branchId"=${scope.branchId}
          AND (${canViewCosts} OR c.kind<>'PURCHASE_COST')
          AND (${status}='' OR c.status=${status})
          AND (${kind}='' OR c.kind=${kind})
          AND (
            ${q}=''
            OR position(lower(${q}) in lower(concat_ws(' ',p.name,p.category,p.brand)))>0
          )
    ), totals AS (SELECT count(*)::integer AS total FROM matching),
    page AS (SELECT * FROM matching ORDER BY "createdAt" DESC,id DESC LIMIT ${size} OFFSET ${offset})
    SELECT page.*,totals.total FROM totals LEFT JOIN page ON true
    ORDER BY page."createdAt" DESC,page.id DESC
  `;
  const total=records[0]?.total ?? 0;
  const page=records.filter(row=>row.id!==null).map(({total,...row})=>row);
  return {page,total,nextOffset:offset+size<total?offset+size:null};
}
module.exports={pagination,listPage};
