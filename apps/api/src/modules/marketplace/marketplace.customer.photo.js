'use strict';
const storage=require('../../lib/storage/objectStorage');
const sharp=require('sharp');
const crypto=require('node:crypto');
const key=req=>'marketplace/buyer-profile/v1/'+crypto.createHash('sha256').update(req.marketplaceCustomer.id).digest('hex')+'.webp';
const opts={visibility:'private'};
function unavailable(res){return res.status(503).json({message:'Profile photo storage is unavailable.'});}
async function get(req,res){res.set('Cache-Control','no-store');try{const o=await storage.downloadObject(key(req),opts);if(o.contentType!=='image/webp'||o.body.length>524288)return unavailable(res);return res.json({photo:'data:image/webp;base64,'+o.body.toString('base64')});}catch(e){if(e?.name==='NoSuchKey'||e?.$metadata?.httpStatusCode===404)return res.json({photo:null});return unavailable(res);}}
async function put(req,res){res.set('Cache-Control','no-store');try{const raw=req.body?.image;if(typeof raw!=='string'||raw.length>90000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw))return res.status(400).json({message:'Choose a PNG, JPEG or WebP image up to 64 KB after resizing.'});const bytes=Buffer.from(raw.split(',')[1],'base64');if(bytes.length>65536)return res.status(400).json({message:'Resized image exceeds 64 KB.'});const img=sharp(bytes,{limitInputPixels:16000000,failOn:'error'});const meta=await img.metadata();if(!['png','jpeg','webp'].includes(meta.format)||(meta.pages||1)>1)return res.status(400).json({message:'Choose a still image.'});const body=await img.rotate().resize(256,256,{fit:'cover'}).webp({quality:85}).toBuffer();await storage.uploadObject({key:key(req),body,contentType:'image/webp',cacheControl:'private, no-store',...opts});return res.json({photo:'data:image/webp;base64,'+body.toString('base64')});}catch{return unavailable(res);}}
async function remove(req,res){res.set('Cache-Control','no-store');try{await storage.deleteObject(key(req),opts);return res.json({photo:null});}catch{return unavailable(res);}}
module.exports={get,put,remove};
