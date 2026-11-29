"use strict";
const prisma = require('../../config/database');
const crypto = require('node:crypto');
const guard = fn => async (req,res) => {
  res.set('Cache-Control','no-store');
  try { return await fn(req,res); }
  catch (_) { return res.status(503).json({message:'Account settings are temporarily unavailable. Please try again.'}); }
};
const listSessions=guard(async(req,res)=>{
  const sessions=await prisma.marketplaceCustomerSession.findMany({where:{customerId:req.marketplaceCustomer.id,isRevoked:false,expiresAt:{gt:new Date()}},select:{id:true,userAgent:true,createdAt:true,lastSeenAt:true,expiresAt:true},orderBy:{createdAt:'desc'}});
  return res.json({sessions:sessions.map(s=>({...s,userAgent:String(s.userAgent||'Unknown device').slice(0,240),current:s.id===req.marketplaceCustomerSession.id}))});
});
const revokeSession=guard(async(req,res)=>{
  const id=String(req.params.id||'');
  if(!/^[a-f0-9-]{36}$/i.test(id)||id===req.marketplaceCustomerSession.id) return res.status(400).json({message:'Use Sign out for this device.'});
  const result=await prisma.marketplaceCustomerSession.updateMany({where:{id,customerId:req.marketplaceCustomer.id,isRevoked:false,expiresAt:{gt:new Date()}},data:{isRevoked:true,revokedAt:new Date()}});
  if(result.count!==1)return res.status(404).json({message:'Active session not found.'});
  return res.json({revoked:true});
});
const getSettings=guard(async(req,res)=>{
  const id=req.marketplaceCustomer.id;
  const [prefs,requests]=await Promise.all([
    prisma.$queryRaw`SELECT "orderUpdates","offers" FROM "MarketplaceBuyerPreference" WHERE "customerId"=${id}`,
    prisma.$queryRaw`SELECT "id","kind","status","createdAt" FROM "MarketplaceBuyerPrivacyRequest" WHERE "customerId"=${id} ORDER BY "createdAt" DESC LIMIT 20`
  ]);
  return res.json({preferences:prefs[0]||{orderUpdates:true,offers:false},requests});
});
const updateSettings=guard(async(req,res)=>{
  const body=req.body||{}, keys=Object.keys(body);
  if(keys.length!==1||!['orderUpdates','offers'].includes(keys[0])||typeof body[keys[0]]!=='boolean')return res.status(400).json({message:'Invalid notification preference.'});
  const id=req.marketplaceCustomer.id;
  const rows=keys[0]==='orderUpdates' ? await prisma.$queryRaw`INSERT INTO "MarketplaceBuyerPreference" ("customerId","orderUpdates") VALUES (${id},${body.orderUpdates}) ON CONFLICT ("customerId") DO UPDATE SET "orderUpdates"=EXCLUDED."orderUpdates","updatedAt"=CURRENT_TIMESTAMP RETURNING "orderUpdates","offers"` : await prisma.$queryRaw`INSERT INTO "MarketplaceBuyerPreference" ("customerId","offers") VALUES (${id},${body.offers}) ON CONFLICT ("customerId") DO UPDATE SET "offers"=EXCLUDED."offers","updatedAt"=CURRENT_TIMESTAMP RETURNING "orderUpdates","offers"`;
  return res.json({preferences:rows[0]});
});
const requestPrivacy=guard(async(req,res)=>{
  if(req.body?.kind==='EXPORT') return require('./marketplace.customer.export').handle(req,res);
  const body=req.body||{};
  if(Object.keys(body).some(k=>!['kind','confirm'].includes(k))||!['EXPORT','DELETE'].includes(body.kind)||body.confirm!==true)return res.status(400).json({message:'Confirm your request first.'});
  const id=req.marketplaceCustomer.id,kind=body.kind;
  const result=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${"BA07:"+id},0))) x`;
    const rows=await tx.$queryRaw`SELECT "id","kind","status","createdAt" FROM "MarketplaceBuyerPrivacyRequest" WHERE "customerId"=${id} AND "kind"=${kind} AND "status"='PENDING' LIMIT 1`;
    if(rows.length)return rows[0];
    const created=await tx.$queryRaw`INSERT INTO "MarketplaceBuyerPrivacyRequest" ("id","customerId","kind") VALUES (${crypto.randomUUID()},${id},${kind}) RETURNING "id","kind","status","createdAt"`;
    return created[0];
  });
  return res.status(202).json({request:result});
});
module.exports={listSessions,revokeSession,getSettings,updateSettings,requestPrivacy};
