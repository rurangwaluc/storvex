'use strict';
const crypto = require('node:crypto');
const prisma = require('../../config/database');
const auth = require('./marketplace.customer.auth');
const core = require('./marketplace.customer.otp.core');
const { Resend } = require('resend');
const { loginProtection, sendLoginProtectionError } = require('../../lib/security/loginProtection');
const { getClientIp } = require('../../lib/security/clientIp');
const PREFIX = 'BA06_V1:';
const TTL = 600000;
function digest(pepper, id, slot, context, code) {
  return crypto.createHmac('sha256',core.strongSecret(pepper)).update(JSON.stringify([PREFIX,id,slot,context,code])).digest('hex');
}
function equal(a,b) { return /^[a-f0-9]{64}$/.test(a||'') && /^[a-f0-9]{64}$/.test(b||'') && crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex')); }
function config(channel) {
  const pepper = core.strongSecret(process.env.RETAIL_EMAIL_LOGIN_PEPPER);
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM) throw new Error('Email unavailable');
  const sid = process.env.MARKETPLACE_CONTACT_VERIFY_SERVICE_SID;
  if (channel==='PHONE' && (!sid || sid===process.env.TWILIO_VERIFY_SERVICE_SID || !process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN)) throw new Error('Dedicated phone verification unavailable');
  return {pepper, mail:new Resend(process.env.RESEND_API_KEY), from:process.env.RESEND_FROM, service:channel==='PHONE'?require('twilio')(process.env.TWILIO_ACCOUNT_SID,process.env.TWILIO_AUTH_TOKEN).verify.v2.services(sid):null};
}
async function send(cfg,to,code,subject) {
  const result=await cfg.mail.emails.send({from:cfg.from,to,subject,text:`Your Storvex account contact verification code is ${code}. It expires in 10 minutes. Do not share this code. If you did not request this change, secure your account.`});
  if(result?.error || !result?.data?.id) throw new Error('Delivery failed');
}
async function lock(tx,id) { await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${PREFIX+id},0))) x`; }
function reply(res,status,message){return res.status(status).json({message});}
async function request(req,res){
  res.set('Cache-Control','no-store');
  const c=req.marketplaceCustomer, session=req.marketplaceCustomerSession;
  const channel=req.body?.channel;
  if(!['EMAIL','PHONE'].includes(channel)||!c?.emailVerifiedAt||!session?.id) return reply(res,403,'A verified current email and active session are required.');
  let target,cfg,reservation,id;
  try { target=channel==='EMAIL'?core.normalizeEmail(req.body?.target):auth.normalizeCustomerPhone(req.body?.target,auth.resolveCustomerMarket(c.countryCode)); if(!target || (channel==='PHONE'&&!/^2507\d{8}$/.test(target.replace(/^\+/,'')))) throw new Error();  if(channel==='EMAIL'&&target===c.email) return reply(res,400,'Enter a different email address.'); } catch {return reply(res,400,'Enter a valid contact.');}
  try {cfg=config(channel);} catch {return reply(res,503,'Contact verification is not configured.');}
  try {
    reservation=await loginProtection.begin({namespace:'marketplace-contact-change-request',identifier:target,ip:getClientIp(req)});
    const oldCode=core.generateCode(), newCode=core.generateCode(); id=crypto.randomUUID();
    const context=JSON.stringify({session:session.id,email:c.email,phone:c.phone,country:c.countryCode,target,channel});
    const now=new Date();
    const created=await prisma.$transaction(async tx=>{
      await lock(tx,c.id);
      const recent=await tx.marketplaceCustomerVerification.findMany({where:{customerId:c.id,codeHash:{startsWith:PREFIX},createdAt:{gte:new Date(now.getTime()-900000)}},orderBy:{createdAt:'desc'},take:5});
      if(recent.length>=5 || (recent[0] && now-recent[0].createdAt<60000))return false;
      await tx.marketplaceCustomerVerification.updateMany({where:{customerId:c.id,codeHash:{startsWith:PREFIX},verifiedAt:null},data:{expiresAt:now}});
      await tx.marketplaceCustomerVerification.create({data:{id,customerId:c.id,channel,target:context,codeHash:PREFIX+'pending',expiresAt:new Date(now.getTime()+TTL)}});
      return true;
    });
    await loginProtection.failed(reservation);reservation=null;
    if(!created)return reply(res,429,'Wait before requesting another code.');
    // No login OTP is issued or accepted by this flow.
    const owner=await prisma.marketplaceCustomer.findFirst({where:{id:{not:c.id},[channel==='EMAIL'?'email':'phone']:target},select:{id:true}});
    if(owner) return reply(res,409,'This contact cannot be used.');
    await send(cfg,c.email,oldCode,'Confirm your Storvex contact change');
    let proof;
    if(channel==='EMAIL'){await send(cfg,target,newCode,'Verify your new Storvex email');proof=digest(cfg.pepper,id,'new',context,newCode);}
    else {const v=await cfg.service.verifications.create({to:'+'+target.replace(/^\+/,''),channel:'sms'});if(v.status!=='pending'||!/^VE[a-f0-9]{32}$/i.test(v.sid||''))throw new Error('SMS not accepted');proof=v.sid;}
    const result=await prisma.marketplaceCustomerVerification.updateMany({where:{id,customerId:c.id,codeHash:PREFIX+'pending',expiresAt:{gt:new Date()}},data:{codeHash:PREFIX+digest(cfg.pepper,id,'old',context,oldCode)+':'+proof}});
    if(result.count!==1)throw new Error('Challenge superseded');
    return res.json({id,expiresInSeconds:600});
  }catch(e){if(reservation)try{await loginProtection.cancelled(reservation);}catch{};if(id)await prisma.marketplaceCustomerVerification.updateMany({where:{id,customerId:c.id},data:{expiresAt:new Date()}}).catch(()=>{});if(sendLoginProtectionError(res,e))return;return reply(res,503,'Could not send verification codes. Try again later.');}
}
async function verify(req,res){
  res.set('Cache-Control','no-store');
  const c=req.marketplaceCustomer, s=req.marketplaceCustomerSession;
  const {id,oldCode,newCode}=req.body||{};
  if(!/^[a-f0-9-]{36}$/i.test(id||'')||!/^\d{6}$/.test(oldCode||'')||!/^\d{6}$/.test(newCode||''))return reply(res,400,'Enter both six-digit codes.');
  try {
    const result=await prisma.$transaction(async tx=>{
      await lock(tx,c.id);
      const r=await tx.marketplaceCustomerVerification.findFirst({where:{id,customerId:c.id,codeHash:{startsWith:PREFIX}}});
      if(!r||r.verifiedAt||r.expiresAt<=new Date()||r.attempts>=5)return null;
      const ctx=JSON.parse(r.target);
      if(ctx.session!==s.id||ctx.email!==c.email||ctx.phone!==c.phone||ctx.country!==c.countryCode||ctx.channel!==r.channel)return null;
      const cfg=config(r.channel), [oldProof,newProof]=r.codeHash.slice(PREFIX.length).split(':');
      if(!newProof)return null;
      await tx.marketplaceCustomerVerification.update({where:{id},data:{attempts:{increment:1}}});
      if(!equal(oldProof,digest(cfg.pepper,id,'old',r.target,oldCode)))return null;
      let valid=false;
      if(r.channel==='EMAIL')valid=equal(newProof,digest(cfg.pepper,id,'new',r.target,newCode));
      else if(r.channel==='PHONE'&&/^VE[a-f0-9]{32}$/i.test(newProof)){try{const v=await cfg.service.verificationChecks.create({verificationSid:newProof,code:newCode});valid=v.status==='approved'&&v.sid===newProof&&v.to==='+'+ctx.target.replace(/^\+/,'');}catch{return null;}}
      if(!valid)return null;
      const now=new Date();
      const session=await tx.marketplaceCustomerSession.findFirst({where:{id:s.id,customerId:c.id,isRevoked:false,expiresAt:{gt:now}}});if(!session)return null;
      const change=r.channel==='EMAIL'?{email:ctx.target,emailVerifiedAt:now}:{phone:ctx.target,phoneVerifiedAt:now};
      const updated=await tx.marketplaceCustomer.updateMany({where:{id:c.id,status:'ACTIVE',email:ctx.email,phone:ctx.phone,countryCode:ctx.country,emailVerifiedAt:{not:null},passwordHash:c.passwordHash},data:change});
      if(updated.count!==1)return null;
      await tx.marketplaceCustomerVerification.update({where:{id},data:{verifiedAt:now}});
      await tx.marketplaceCustomerVerification.updateMany({where:{customerId:c.id,id:{not:id},codeHash:{startsWith:PREFIX},verifiedAt:null},data:{expiresAt:now}});
      // Other sessions and outstanding password-reset credentials must not survive contact replacement.
      await tx.marketplaceCustomerSession.updateMany({where:{customerId:c.id,id:{not:s.id},isRevoked:false},data:{isRevoked:true,revokedAt:now}});
      await tx.marketplaceCustomerPasswordReset.updateMany({where:{customerId:c.id,usedAt:null},data:{usedAt:now}});
      return tx.marketplaceCustomer.findUnique({where:{id:c.id}});
    },{timeout:20000});
    if(!result)return reply(res,400,'Codes invalid, expired or already used. Try again or request new codes.');
    return res.json({customer:auth.publicCustomer(result)});
  }catch(e){return reply(res,e?.code==='P2002'?409:503,'Contact change could not be completed. Request new codes and try again.');}
}
module.exports={request,verify};
