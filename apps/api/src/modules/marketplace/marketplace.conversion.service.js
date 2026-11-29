"use strict";
const SQL = `WITH events AS (
 SELECT e.*, CASE WHEN e."marketplaceCustomerId" IS NOT NULL THEN 'customer:'||e."marketplaceCustomerId" WHEN nullif(e."visitorId",'') IS NOT NULL THEN 'visitor:'||e."visitorId" END AS identity
 FROM "MarketplaceAnalyticsEvent" e WHERE e."tenantId"=$1 AND e."occurredAt">=($3::text::timestamptz AT TIME ZONE 'UTC') AND e."occurredAt"<($4::text::timestamptz AT TIME ZONE 'UTC')
), viewed AS (
 SELECT e.identity AS buyer,e."productId" AS product,min(e."occurredAt") AS first_view
 FROM events e JOIN "Product" p ON p.id=e."productId" AND p."tenantId"=e."tenantId"
 WHERE e."tenantId"=$1 AND ($2='' OR e."productId"=$2) AND e."eventType"='PRODUCT_VIEW'
 AND e.identity IS NOT NULL AND e."occurredAt">=($3::text::timestamptz AT TIME ZONE 'UTC') AND e."occurredAt"<($4::text::timestamptz AT TIME ZONE 'UTC')
 GROUP BY 1,2
), matched AS (
 SELECT v.*, EXISTS(SELECT 1 FROM events e WHERE e."tenantId"=$1 AND e.identity=v.buyer AND e."productId"=v.product AND e."eventType"='ADD_TO_CART' AND e."occurredAt">=v.first_view AND e."occurredAt"<($4::text::timestamptz AT TIME ZONE 'UTC')) AS cart,
 EXISTS(SELECT 1 FROM "MarketplaceRequest" r JOIN "MarketplaceRequestItem" i ON i."requestId"=r.id AND i."productId"=v.product WHERE r."tenantId"=$1 AND ('customer:'||r."marketplaceCustomerId")=v.buyer AND r."submittedAt">=v.first_view AND r."submittedAt"<($4::text::timestamptz AT TIME ZONE 'UTC')) AS ordered,
 EXISTS(SELECT 1 FROM "MarketplaceRequest" r JOIN "MarketplaceRequestItem" i ON i."requestId"=r.id AND i."productId"=v.product WHERE r."tenantId"=$1 AND ('customer:'||r."marketplaceCustomerId")=v.buyer AND r."submittedAt">=v.first_view AND r."submittedAt"<($4::text::timestamptz AT TIME ZONE 'UTC') AND r.status='COMPLETED' AND r."completedAt">=r."submittedAt" AND r."completedAt"<($4::text::timestamptz AT TIME ZONE 'UTC')) AS completed
 FROM viewed v
), totals AS (
 SELECT 'product' AS scope, product AS "productId", count(DISTINCT buyer)::int AS viewed,
 count(DISTINCT buyer) FILTER(WHERE cart)::int AS carts,
 count(DISTINCT buyer) FILTER(WHERE ordered)::int AS ordered,
 count(DISTINCT buyer) FILTER(WHERE completed)::int AS completed
 FROM matched GROUP BY product
 UNION ALL
 SELECT 'store' AS scope, NULL AS "productId", count(DISTINCT buyer)::int AS viewed,
 count(DISTINCT buyer) FILTER(WHERE cart)::int AS carts,
 count(DISTINCT buyer) FILTER(WHERE ordered)::int AS ordered,
 count(DISTINCT buyer) FILTER(WHERE completed)::int AS completed
 FROM matched
) SELECT scope,"productId",viewed,carts,ordered,completed FROM totals`;
const empty=()=>({viewed:0,carts:0,ordered:0,completed:0,rate:null});
function summarize(rows){const byProduct=new Map();let store=empty();for(const row of rows){const {scope,productId,...v}=row;const result={...v,rate:v.viewed?v.completed/v.viewed*100:null};if(scope==='store')store=result;else if(scope==='product' && productId!==null)byProduct.set(productId,result);else throw new Error('Unexpected conversion aggregation scope');}return {store,byProduct};}
async function conversion(tx,tenant,product,start,end){return summarize(await tx.$queryRawUnsafe(SQL,tenant,product,start.toISOString(),end.toISOString()));}
module.exports={SQL,conversion,summarize};
