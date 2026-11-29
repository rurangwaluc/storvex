"use strict";
const db=require('../../config/database');
const {conversion}=require("./marketplace.conversion.service");
const DAY=86400000;
function range(days,now=new Date()){const end=new Date(now);end.setUTCHours(0,0,0,0);end.setUTCDate(end.getUTCDate()+1);return {start:new Date(+end-days*DAY),end,previous:new Date(+end-2*days*DAY)};}
function parse(q){const days=Number(q.days||30),productId=q.productId||'';if(![7,30,90].includes(days)||typeof productId!=='string'||(productId&&!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)))throw Object.assign(new Error('Invalid performance filter'),{status:400});return {days,productId};}
const n=x=>Number(x||0);
async function getPerformance(tenant,q={},database=db){if(!tenant)throw Object.assign(new Error('Business context required'),{status:400});const {days,productId}=parse(q),{start,end,previous}=range(days);
return database.$transaction(async tx=>{
await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
// Prisma DateTime columns store UTC wall-clock timestamps. Keep every comparison and day bucket in UTC.
await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
const products=await tx.$queryRaw`SELECT id,coalesce(nullif("marketplaceTitle",''),name) AS title FROM "Product" WHERE "tenantId"=${tenant} ORDER BY title,id`;
if(productId&&!products.some(p=>p.id===productId))throw Object.assign(new Error('Product not found'),{status:404});
const params=[tenant,productId,previous,end];
const ev=await tx.$queryRawUnsafe(`SELECT to_char("occurredAt",'YYYY-MM-DD') AS "day", "productId", "eventType"::text AS kind,coalesce(nullif(source,''),'Unknown') AS source,count(*)::int AS count FROM "MarketplaceAnalyticsEvent" WHERE "tenantId"=$1 AND ($2='' OR "productId"=$2) AND "occurredAt">=$3 AND "occurredAt"<$4 AND "eventType" IN ('PRODUCT_VIEW','ADD_TO_CART','SAVE_PRODUCT') GROUP BY 1,2,3,4`,...params);
const orders=await tx.$queryRawUnsafe(`WITH selected AS (SELECT r.id,r.currency,r.status,to_char(r."submittedAt",'YYYY-MM-DD') AS "day",sum(i."lineTotal")::float8 AS revenue FROM "MarketplaceRequest" r JOIN "MarketplaceRequestItem" i ON i."requestId"=r.id JOIN "Product" p ON p.id=i."productId" AND p."tenantId"=r."tenantId" WHERE r."tenantId"=$1 AND ($2='' OR i."productId"=$2) AND r."submittedAt">=$3 AND r."submittedAt"<$4 GROUP BY r.id,r.currency,r.status,4) SELECT "day",currency,count(*)::int AS orders,count(*) FILTER(WHERE status='COMPLETED')::int AS completed,coalesce(sum(revenue) FILTER(WHERE status='COMPLETED'),0)::float8 AS revenue FROM selected GROUP BY 1,2`,...params);
const productRows=await tx.$queryRawUnsafe(`SELECT i."productId",count(DISTINCT r.id)::int AS orders,coalesce(sum(i."lineTotal") FILTER(WHERE r.status='COMPLETED'),0)::float8 AS revenue FROM "MarketplaceRequest" r JOIN "MarketplaceRequestItem" i ON i."requestId"=r.id JOIN "Product" p ON p.id=i."productId" AND p."tenantId"=r."tenantId" WHERE r."tenantId"=$1 AND ($2='' OR i."productId"=$2) AND r."submittedAt">=$3 AND r."submittedAt"<$4 GROUP BY 1`,tenant,productId,start,end);
const ratings=await tx.$queryRawUnsafe(`SELECT r.rating,count(*)::int AS count,count(*) FILTER(WHERE a."reviewUpdatedAt"=r."updatedAt")::int AS replied FROM "MarketplaceProductReview" r LEFT JOIN "MarketplaceReviewReply" a ON a."reviewId"=r.id WHERE r."tenantId"=$1 AND ($2='' OR r."productId"=$2) AND r."createdAt">=$3 AND r."createdAt"<$4 AND r.status='APPROVED' GROUP BY 1`,tenant,productId,start,end);
const currencies=[...new Set(orders.map(x=>x.currency))];const currency=currencies.length===1?currencies[0]:'RWF',moneyAvailable=currencies.length<=1;
const blank=()=>({orders:0,completed:0,revenue:0,views:0,carts:0,saves:0});const current=blank(),prior=blank(),daily=Array.from({length:days},(_,i)=>({day:new Date(+start+i*DAY).toISOString().slice(0,10),...blank()})),dailyMap=new Map(daily.map(x=>[x.day,x]));const sourceMap=new Map(),pm=new Map();const get=id=>{if(!pm.has(id))pm.set(id,{productId:id,...blank()});return pm.get(id)};const kinds={PRODUCT_VIEW:'views',ADD_TO_CART:'carts',SAVE_PRODUCT:'saves'};
for(const e of ev){const k=kinds[e.kind],d=dailyMap.get(e.day);if(!k)continue;(d?current:prior)[k]+=n(e.count);if(d){d[k]+=n(e.count);if(e.productId)get(e.productId)[k]+=n(e.count);if(k==='views')sourceMap.set(e.source,(sourceMap.get(e.source)||0)+n(e.count));}}
for(const o of orders){const d=dailyMap.get(o.day);for(const k of ['orders','completed','revenue']){(d?current:prior)[k]+=n(o[k]);if(d)d[k]+=n(o[k]);}}
for(const p of productRows){const m=get(p.productId);m.orders=n(p.orders);m.revenue=n(p.revenue);}
const searches=await tx.$queryRawUnsafe(`SELECT "searchTerm" AS term,count(*)::int AS count FROM "MarketplaceAnalyticsEvent" WHERE "tenantId"=$1 AND "eventType"='SEARCH_NO_RESULTS' AND "searchTerm" IS NOT NULL AND "occurredAt">=$2 AND "occurredAt"<$3 GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 10`,tenant,start,end);
const byId=new Map(products.map(p=>[p.id,p]));const top=[...pm.values()].filter(p=>byId.has(p.productId)).sort((a,b)=>moneyAvailable?b.revenue-a.revenue||b.orders-a.orders||b.views-a.views:b.orders-a.orders||b.views-a.views).slice(0,10);
const images=top.length?await tx.$queryRawUnsafe(`SELECT DISTINCT ON ("productId") "productId",coalesce("thumbnailUrl",url) AS image FROM "ProductImage" WHERE "tenantId"=$1 AND "productId"=ANY($2::text[]) AND "isMarketplaceApproved" AND "imageType"='CLEANED' ORDER BY "productId","isPrimary" DESC,"sortOrder",id`,tenant,top.map(x=>x.productId)):[];const im=new Map(images.map(x=>[x.productId,x.image]));
const total=ratings.reduce((a,r)=>a+n(r.count),0),replied=ratings.reduce((a,r)=>a+n(r.replied),0),average=total?ratings.reduce((a,r)=>a+r.rating*n(r.count),0)/total:null;
const linked=await conversion(tx,tenant,productId,start,end);
if(!moneyAvailable){for(const row of [current,prior,...daily,...top])row.revenue=null;}
return {range:{days,start,end},currency,moneyAvailable,current,prior,daily,products,searches:productId?[]:searches,top:top.map(p=>({...p,title:byId.get(p.productId).title,image:im.get(p.productId)||null,conversion:linked.byProduct.get(p.productId)||null})),sources:[...sourceMap].map(([source,count])=>({source,count})).sort((a,b)=>b.count-a.count),reviews:{total,replied,average,distribution:ratings},conversion:linked.store,coverage:'Conversion measures recorded visitor and buyer identities. Only orders linked to a verified buyer after a product view count as conversions. Unlinked orders are not attributed.'};
},{isolationLevel:'RepeatableRead',timeout:30000});}
module.exports={getPerformance,parse,range};
