const prisma = require('../../config/database');
const {getSavedListingReadiness}=require('../inventory/inventory.controller');
const CTE = `WITH readiness AS (SELECT value AS id FROM jsonb_array_elements_text($5::jsonb)), events AS (
 SELECT "productId", count(*) FILTER (WHERE "eventType"='PRODUCT_VIEW' AND "occurredAt">=$2)::int AS views,
 count(*) FILTER (WHERE "eventType"='PRODUCT_VIEW' AND "occurredAt"<$2)::int AS previous,
 count(*) FILTER (WHERE "eventType"='PRODUCT_VIEW' AND "occurredAt">=$2 AND metadata->>'observedAvailability'='out_of_stock')::int AS stockviews,
 count(*) FILTER (WHERE "eventType"='ADD_TO_CART' AND "occurredAt">=$2)::int AS carts
 FROM "MarketplaceAnalyticsEvent" WHERE "tenantId"=$1 AND "occurredAt">=$3 AND "occurredAt"<=$4 GROUP BY "productId"
), orders AS (
 SELECT i."productId", count(DISTINCT r.id)::int AS orders, count(DISTINCT r.id) FILTER (WHERE r.status='COMPLETED')::int AS completed
 FROM "MarketplaceRequestItem" i JOIN "MarketplaceRequest" r ON r.id=i."requestId" WHERE r."tenantId"=$1 AND r."submittedAt">=$2 AND r."submittedAt"<=$4 GROUP BY i."productId"
), stock AS (
 SELECT b."productId", sum(greatest(0,b."qtyOnHand"-b."qtyReserved"))::int AS available FROM "BranchInventory" b JOIN "Branch" l ON l.id=b."branchId" AND l."tenantId"=b."tenantId" WHERE b."tenantId"=$1 AND l.status='ACTIVE' GROUP BY b."productId"
), catalogue AS (
 SELECT p.id, p.name, coalesce(nullif(p."marketplaceTitle",''),p.name) AS title, p.category, p.sku,p.barcode,p."marketplaceSlug" AS slug,p."marketplaceStatus"::text AS status,
 coalesce(p."marketplacePrice",p."sellPrice") AS regular, CASE WHEN p."marketplaceSalePrice">=0 AND p."marketplaceSalePrice"<coalesce(p."marketplacePrice",p."sellPrice") AND (p."marketplaceSaleStartsAt" IS NULL OR p."marketplaceSaleStartsAt"<=$4) AND (p."marketplaceSaleEndsAt" IS NULL OR p."marketplaceSaleEndsAt">=$4) AND (p."marketplaceSaleStartsAt" IS NULL OR p."marketplaceSaleEndsAt" IS NULL OR p."marketplaceSaleEndsAt">p."marketplaceSaleStartsAt") THEN p."marketplaceSalePrice" END AS sale,
 coalesce(s.available,0) AS available, coalesce(e.views,0) AS views,coalesce(e.previous,0) AS previous,coalesce(e.stockviews,0) AS stockviews,coalesce(e.carts,0) AS carts,coalesce(o.orders,0) AS orders,coalesce(o.completed,0) AS completed,
 (SELECT coalesce(im."thumbnailUrl",im.url) FROM "ProductImage" im WHERE im."tenantId"=$1 AND im."productId"=p.id AND im."isMarketplaceApproved" AND im."imageType"='CLEANED' AND nullif(im.url,'') IS NOT NULL ORDER BY im."isPrimary" DESC,im."sortOrder",im.id LIMIT 1) AS image,
 EXISTS (SELECT 1 FROM readiness r WHERE r.id=p.id) AS incomplete
 FROM "Product" p LEFT JOIN events e ON e."productId"=p.id LEFT JOIN orders o ON o."productId"=p.id LEFT JOIN stock s ON s."productId"=p.id WHERE p."tenantId"=$1 AND p."isActive"
)`;
// Validate saved listings with the same helper used by publication. Keyset batches
// avoid unbounded IN clauses; one repeatable-read snapshot keeps all totals aligned.
async function catalogueReadiness(db, tenantId){
 const invalid=new Map();let lastId=null;
 for(;;){
  const ids=await db.product.findMany({where:{tenantId,isActive:true,...(lastId?{id:{gt:lastId}}:{})},select:{id:true},orderBy:{id:'asc'},take:250});
  if(!ids.length)break;
  const batch=await getSavedListingReadiness(db,tenantId,ids.map(p=>p.id));
  for(const {id} of ids){const errors=batch.get(id);if(!Array.isArray(errors))throw Error('Listing readiness unavailable');if(errors.length)invalid.set(id,errors);}
  lastId=ids[ids.length-1].id;
 }
 return invalid;
}
function safeSlug(value){return typeof value==='string'&&value.length<=100&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)?value:null;}
async function ownListing(req,res){
 // This read runs behind the existing authenticated, tenant/entitlement/permission
 // protected store route. It grants no new authority to the public event endpoint.
 res.set('Cache-Control','private, no-store');
 const tenantId=req.user.tenantId,storeSlug=safeSlug(req.query.storeSlug),productSlug=safeSlug(req.query.productSlug);
 if(!storeSlug||!productSlug)return res.status(400).json({message:'Valid store and product required'});
 try{
  const profile=await prisma.marketplaceSellerProfile.findUnique({where:{tenantId},select:{publicSlug:true,marketplaceEnabled:true}});
  if(!profile?.marketplaceEnabled||profile.publicSlug!==storeSlug)return res.json({ownListing:false});
  const product=await prisma.product.findFirst({where:{tenantId,marketplaceSlug:productSlug,marketplaceStatus:'PUBLISHED',isActive:true},select:{id:true}});
  return res.json({ownListing:!!product});
 }catch(error){console.error('MP04 owner preview verification failed',error?.code||error?.name);return res.status(503).json({message:'Unable to verify listing ownership'});}
}
async function list(req,res){
 if(req.user?.role!=='OWNER'||req.user?.isOwner!==true||!req.user?.tenantId) return res.status(403).json({message:'Owner access required'});
 if(req.query?.mode==='owner-preview')return ownListing(req,res);
 const tenant=req.user.tenantId, q=req.query||{}, days=[7,30,90].includes(Number(q.days))?Number(q.days):30;
 const end=new Date(), start=new Date(+end-days*86400000), previous=new Date(+start-days*86400000);
 const page=Math.max(1,Math.min(100000,parseInt(q.page,10)||1)), size=Number(q.size)===5?5:10;
 const filter=['all','published','unpublished','attention'].includes(q.filter)?q.filter:'all';
 const sort=new Map([['views','views DESC'],['orders','orders DESC'],['price','coalesce(sale,regular) ASC'],['name','lower(title) ASC']]).get(q.sort)||'lower(title) ASC';
 const search=String(q.search||'').slice(0,120), category=String(q.category||'').slice(0,120), availability=['in','out'].includes(q.availability)?q.availability:'';
 const id=String(q.productId||'').slice(0,100);
 try {
 return await prisma.$transaction(async db=>{
 const readiness=await catalogueReadiness(db,tenant);
 const args=[tenant,start,previous,end,JSON.stringify([...readiness.keys()])];
 const [meta]=await db.$queryRawUnsafe(CTE+` SELECT count(*)::int AS total,count(*) FILTER(WHERE status='PUBLISHED')::int AS published,count(*) FILTER(WHERE status<>'PUBLISHED')::int AS unpublished,count(*) FILTER(WHERE incomplete OR (status='PUBLISHED' AND available=0))::int AS attention,coalesce(sum(views),0)::float8 AS views,coalesce(sum(previous),0)::float8 AS previous, count(*) FILTER(WHERE incomplete)::int AS incomplete, count(*) FILTER(WHERE status='PUBLISHED' AND available=0)::int AS outofstock FROM catalogue`,...args);
 const [tracking]=await db.$queryRawUnsafe(`SELECT min("occurredAt") AS first FROM "MarketplaceAnalyticsEvent" WHERE "tenantId"=$1 AND "eventType"='PRODUCT_VIEW'`,tenant);
 const profile=await db.marketplaceSellerProfile.findUnique({where:{tenantId:tenant},select:{publicSlug:true,marketplaceEnabled:true}});
 const business=await db.tenant.findUnique({where:{id:tenant},select:{currencyCode:true}});
 const where=` WHERE ($6='' OR strpos(lower(title),lower($6))>0 OR strpos(lower(name),lower($6))>0 OR strpos(lower(coalesce(sku,'')),lower($6))>0 OR strpos(lower(coalesce(barcode,'')),lower($6))>0 OR strpos(lower(coalesce(category,'')),lower($6))>0) AND ($7='all' OR ($7='published' AND status='PUBLISHED') OR ($7='unpublished' AND status<>'PUBLISHED') OR ($7='attention' AND (incomplete OR (status='PUBLISHED' AND available=0)))) AND ($8='' OR category=$8) AND ($9='' OR ($9='in' AND available>0) OR ($9='out' AND available=0)) AND ($10='' OR id=$10)`;
 const params=[...args,search,filter,category,availability,id];
 const [count]=await db.$queryRawUnsafe(CTE+` SELECT count(*)::int AS total FROM catalogue`+where,...params);
 const rows=await db.$queryRawUnsafe(CTE+` SELECT id,title,category,slug,status,regular,sale,available,views,previous,carts,orders,completed,image,incomplete FROM catalogue`+where+` ORDER BY ${sort},id LIMIT $11 OFFSET $12`,...params,size,(page-1)*size);
 for(const p of rows){p.readinessErrors=readiness.get(p.id)||[];p.readyToPublish=p.readinessErrors.length===0;if(p.incomplete===p.readyToPublish)throw Error("Catalogue readiness mismatch");}
 const categories=await db.product.findMany({where:{tenantId:tenant,isActive:true,category:{not:null}},distinct:['category'],select:{category:true},orderBy:{category:'asc'}});
 const opportunities=await db.$queryRawUnsafe(CTE+` , eligible AS (SELECT *, count(*) OVER (PARTITION BY category) AS peers, avg(views) OVER (PARTITION BY category) AS peeravg FROM catalogue WHERE status='PUBLISHED'), candidates AS (
 SELECT id,title,views,previous,orders,available,stockviews,'stock' AS kind FROM eligible WHERE stockviews>0
 UNION ALL SELECT id,title,views,previous,orders,available,stockviews,'growth' FROM eligible WHERE previous>=20 AND views>=previous*1.4
 UNION ALL SELECT id,title,views,previous,orders,available,stockviews,'interest' FROM eligible WHERE views>=100 AND orders*100<views
 UNION ALL SELECT id,title,views,previous,orders,available,stockviews,'visibility' FROM eligible WHERE peers>=5 AND peeravg>=50 AND views<peeravg*.25
 ), ranked AS (SELECT *,row_number() OVER(PARTITION BY kind ORDER BY CASE WHEN kind='visibility' THEN views END ASC,views DESC,id) AS rank FROM candidates) SELECT id,title,views,previous,orders,available,stockviews,kind FROM ranked WHERE rank=1 ORDER BY kind`,...args);
 let history=[];
 if(id&&rows.length) history=await db.$queryRawUnsafe(`WITH activity AS (
 SELECT to_char("occurredAt",'YYYY-MM-DD') AS day,
 count(*) FILTER (WHERE "eventType"='PRODUCT_VIEW')::int AS views,
 count(*) FILTER (WHERE "eventType"='ADD_TO_CART')::int AS carts
 FROM "MarketplaceAnalyticsEvent" WHERE "tenantId"=$1 AND "productId"=$2 AND "eventType" IN ('PRODUCT_VIEW','ADD_TO_CART') AND "occurredAt">=$3 AND "occurredAt"<=$4 GROUP BY 1
 ), daily_orders AS (
 SELECT to_char(r."submittedAt",'YYYY-MM-DD') AS day,count(DISTINCT r.id)::int AS orders
 FROM "MarketplaceRequestItem" i JOIN "MarketplaceRequest" r ON r.id=i."requestId" WHERE r."tenantId"=$1 AND i."productId"=$2 AND r."submittedAt">=$3 AND r."submittedAt"<=$4 GROUP BY 1
 ) SELECT coalesce(a.day,o.day) AS day,coalesce(a.views,0) AS views,coalesce(a.carts,0) AS carts,coalesce(o.orders,0) AS orders FROM activity a FULL JOIN daily_orders o ON a.day=o.day ORDER BY 1`,tenant,id,start,end);
 return {meta,rows,total:count.total,page,size,categories:categories.map(x=>x.category),opportunities,history,trackingStart:tracking.first,rangeStart:start,rangeEnd:end,profile,currency:business?.currencyCode||null};
 },{isolationLevel:"RepeatableRead",timeout:15000}).then(data=>res.json(data));
 }catch(error){console.error('MP04 read failed',error);return res.status(500).json({message:'Unable to load Marketplace products'});}
}
module.exports={list};
