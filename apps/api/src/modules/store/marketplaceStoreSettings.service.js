'use strict';
const prisma=require('../../config/database');
const {Prisma}=require('@prisma/client');
const {signGetUrl}=require('../../lib/storage/objectStorage');
const {defaults,normalizeStored,normalizePatch,scheduleAllows}=require('./marketplaceStoreSettings.contract');
const missing=()=>Object.assign(new Error('Store settings are not yet available.'),{status:503,code:'MARKETPLACE_SETTINGS_MIGRATION_REQUIRED'});
async function available(db=prisma) {
  // Separate M6 test databases may intentionally use the previous schema.
  const rows=await db.$queryRaw`SELECT to_regclass('public."MarketplaceStoreSettings"') IS NOT NULL AS "present"`;
  return rows[0]?.present===true;
}
function decode(row) { return {configuration:normalizeStored(row?.configuration),coverKey:row?.coverKey||null}; }
async function read(tenantId,db=prisma,{required=false}={}) {
  if(!(await available(db))) { if(required) throw missing(); return decode(null); }
  const rows=await db.$queryRaw`SELECT "configuration", "coverKey" FROM public."MarketplaceStoreSettings" WHERE "tenantId"=${tenantId}`;
  return decode(rows[0]);
}
async function readBatch(tenantIds,db=prisma) {
  const ids=[...new Set(tenantIds.filter(x=>typeof x==='string'&&x))];
  if(!ids.length||!(await available(db))) return new Map();
  const rows=await db.$queryRaw(Prisma.sql`SELECT "tenantId","configuration","coverKey" FROM public."MarketplaceStoreSettings" WHERE "tenantId" IN (${Prisma.join(ids)})`);
  return new Map(rows.map(row=>[row.tenantId,decode(row)]));
}
async function ensure(tenantId,db) {
  if(!(await available(db))) throw missing();
  await db.$executeRaw`INSERT INTO public."MarketplaceStoreSettings" ("tenantId") VALUES (${tenantId}) ON CONFLICT ("tenantId") DO NOTHING`;
}
async function updateConfiguration(tenantId,patch,db=prisma) {
  const normalized=normalizePatch(patch);
  // PostgreSQL's JSONB concatenation is atomic. Independent settings sections do not overwrite one another.
  await ensure(tenantId,db);
  const rows=await db.$queryRaw`UPDATE public."MarketplaceStoreSettings" SET "configuration"="configuration" || ${JSON.stringify(normalized)}::jsonb, "updatedAt"=CURRENT_TIMESTAMP WHERE "tenantId"=${tenantId} RETURNING "configuration","coverKey"`;
  if(rows.length!==1) throw missing();
  return decode(rows[0]);
}
async function changeCover(tenantId,newKey,db=prisma) {
  if(newKey!==null && (typeof newKey!=='string'||!newKey.startsWith(`tenants/${tenantId}/marketplace-cover/`))) throw new Error('Invalid cover storage key');
  return db.$transaction(async tx=>{
    await ensure(tenantId,tx);
    const old=await tx.$queryRaw`SELECT "coverKey" FROM public."MarketplaceStoreSettings" WHERE "tenantId"=${tenantId} FOR UPDATE`;
    const rows=await tx.$queryRaw`UPDATE public."MarketplaceStoreSettings" SET "coverKey"=${newKey},"updatedAt"=CURRENT_TIMESTAMP WHERE "tenantId"=${tenantId} RETURNING "configuration","coverKey"`;
    return {previousKey:old[0]?.coverKey||null,...decode(rows[0])};
  });
}
async function coverUrl(row) {
  if(!row?.coverKey) return null;
  try { return await signGetUrl(row.coverKey,3600); }
  catch (_) { return null; }
}
async function publicFields(row,timezone) {
  const config=row?.configuration||defaults();
  return {coverUrl:await coverUrl(row),publicEmail:config.publicEmail||null,businessHours:config.businessHours,policies:config.policies,scheduleOpen:scheduleAllows(config,timezone)};
}
module.exports={available,read,readBatch,updateConfiguration,changeCover,coverUrl,publicFields};
