'use strict';
const crypto=require('node:crypto');
const sharp=require('sharp');
const prisma=require('../../config/database');
const service=require('./marketplaceStoreSettings.service');
const contract=require('./marketplaceStoreSettings.contract');
const {getMarketplaceSellerProfile,updateMarketplaceSellerProfile,getMarketplaceReadiness}=require('./marketplaceSeller.service');
const {uploadObject,deleteObject}=require('../../lib/storage/objectStorage');
const {invalidatePublicProductsCache}=require('../marketplace/marketplace.public.cache');
function owner(req,res,next) {
  if(!req.user?.tenantId||String(req.user?.role||'').toUpperCase()!=='OWNER') return res.status(403).json({message:'Owner access is required.'});
  next();
}
function fail(res,error) { return res.status(error.status||500).json({message:error.status?error.message:'Store settings could not be saved or loaded.',code:error.code||null,details:error.status?error.details||null:null}); }
async function invalidate() { await invalidatePublicProductsCache(); }
async function tenantContext(tenantId) {
  const {profile}=await getMarketplaceSellerProfile(tenantId);
  const tenant=await prisma.tenant.findUnique({where:{id:tenantId},select:{timezone:true,currencyCode:true,email:true}});
  if(!tenant) throw Object.assign(new Error('Store not found.'),{status:404});
  return {profile,tenant};
}
function emailMode(){if(process.env.NODE_ENV!=='production'&&String(process.env.DEV_EMAIL_ECHO||process.env.DEV_OTP_ECHO||'false').toLowerCase()==='true')return 'TEST_ECHO';return String(process.env.RESEND_API_KEY||'').trim()&&String(process.env.RESEND_FROM||'').trim()?'CONFIGURED':'UNAVAILABLE';}
async function response(tenantId) {
  const {tenant}=await tenantContext(tenantId);
  const row=await service.read(tenantId,prisma,{required:true});
  return {settings:row.configuration,coverUrl:await service.coverUrl(row),coverConfigured:Boolean(row.coverKey),timezone:tenant.timezone,currency:tenant.currencyCode,ownerEmailAvailable:Boolean(tenant.email),emailMode:emailMode(),scheduleOpen:contract.scheduleAllows(row.configuration,tenant.timezone)};
}
async function get(req,res) { try { return res.json(await response(req.user.tenantId)); } catch(e){return fail(res,e);} }
async function patch(req,res) {
  try {
    const tenantId=req.user.tenantId;const {tenant}=await tenantContext(tenantId);
    const changes=contract.normalizePatch(req.body);
    if(changes.businessHours?.enabled) {try {if(!tenant.timezone)throw Error();contract.localClock(tenant.timezone);}catch(_){throw Object.assign(new Error('Configure the business timezone first.'),{status:400});}}
    if((changes.ownerOrderEmail===true||changes.customerOrderEmail===true)&&emailMode()==='UNAVAILABLE') throw Object.assign(new Error('The email provider is not configured.'),{status:409});
    if(changes.ownerOrderEmail===true&&!tenant.email) throw Object.assign(new Error('Add a business email before enabling email alerts.'),{status:400});
    await service.updateConfiguration(tenantId,changes);await invalidate();
    return res.json(await response(tenantId));
  }catch(e){return fail(res,e);}
}
async function delivery(req,res) {
  try { const data=contract.normalizeDelivery(req.body);const profile=await updateMarketplaceSellerProfile(req.user.tenantId,data);return res.json({profile,readiness:await getMarketplaceReadiness(req.user.tenantId)}); }
  catch(e){return fail(res,e);}
}
async function payments(req,res) {
  try { if(!req.body||Object.keys(req.body).length!==1)throw Object.assign(new Error('Invalid payment preferences.'),{status:400});const paymentMethods=contract.normalizePaymentMethods(req.body.paymentMethods); const profile=await updateMarketplaceSellerProfile(req.user.tenantId,{paymentMethods});return res.json({profile,readiness:await getMarketplaceReadiness(req.user.tenantId)}); }
  catch(e){return fail(res,e);}
}
async function cleanup(key,tenantId) { if(typeof key==='string'&&key.startsWith(`tenants/${tenantId}/marketplace-cover/`)){try{await deleteObject(key);}catch(_){console.warn('Marketplace cover cleanup deferred');}} }
async function uploadCover(req,res) {
  const tenantId=req.user.tenantId;let key=null,committed=false;
  try {
    await tenantContext(tenantId);await service.read(tenantId,prisma,{required:true});
    if(!req.file||!['image/png','image/jpeg','image/webp'].includes(req.file.mimetype)||req.file.size>4*1024*1024)return res.status(400).json({message:'Choose a PNG, JPEG or WebP image up to 4 MB.'});
    let image;
    try {const input=sharp(req.file.buffer,{failOn:'error',limitInputPixels:40000000});const info=await input.metadata();if(!['png','jpeg','webp'].includes(info.format)||info.pages>1||!info.width||!info.height)throw Error();image=await input.rotate().resize(1600,450,{fit:'cover',position:'centre'}).webp({quality:85}).toBuffer();}
    catch(_){return res.status(422).json({message:'The cover image could not be prepared.'});}
    key=`tenants/${tenantId}/marketplace-cover/${crypto.randomUUID()}.webp`;
    await uploadObject({key,body:image,contentType:'image/webp'});
    const result=await service.changeCover(tenantId,key);committed=true;
    await invalidate();await cleanup(result.previousKey,tenantId);
    return res.json(await response(tenantId));
  }catch(e){if(key&&!committed)await cleanup(key,tenantId);return fail(res,e);}
}
async function removeCover(req,res) {
  try { const tenantId=req.user.tenantId;await tenantContext(tenantId);const result=await service.changeCover(tenantId,null);await invalidate();await cleanup(result.previousKey,tenantId);return res.json(await response(tenantId)); }
  catch(e){return fail(res,e);}
}
module.exports={owner,get,patch,delivery,payments,uploadCover,removeCover};
