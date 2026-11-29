"use strict";
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const { Resend } = require("resend");
const prisma = require("../../config/database");
const { loginProtection, sendLoginProtectionError } = require("../../lib/security/loginProtection");
const { getClientIp } = require("../../lib/security/clientIp");
const { buildBrandedOtpEmail, withInlineBrandLogo } = require("../notifications/storvexEmailDesign");
const customerAuth = require("./marketplace.customer.auth");
const core = require("./marketplace.customer.otp.core");
const guestJourney = require("./marketplace.guestJourney");
const TTL = 10 * 60 * 1000;
const COOLDOWN = 60 * 1000;
const WINDOW = 15 * 60 * 1000;
const MAX_SENDS = 5;
const MAX_ATTEMPTS = 5;
const GENERIC = "If this email is eligible, a verification code will be sent.";
const invalid = { message:"Invalid or expired code. Request a new code and try again.",code:"MARKETPLACE_CUSTOMER_OTP_INVALID" };
function settings() {
  if (process.env.MARKETPLACE_CUSTOMER_OTP_ENABLED !== "true") return null;
  const pepper = process.env.RETAIL_EMAIL_LOGIN_PEPPER;
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM || !pepper) return null;
  try { core.strongSecret(pepper); } catch { return null; }
  return { pepper, resend: new Resend(process.env.RESEND_API_KEY), from:process.env.RESEND_FROM };
}
function reject(res, error) {
  if (sendLoginProtectionError(res,error)) return;
  // Do not expose internal email, Prisma, or signing errors.
  console.error("Marketplace customer OTP failed:", error?.code || error?.name || "unknown");
  return res.status(500).json({message:"Verification is temporarily unavailable.",code:"MARKETPLACE_CUSTOMER_OTP_UNAVAILABLE"});
}
function validateBody(body) {
  const purpose = body?.purpose;
  if (!["LOGIN","SIGNUP"].includes(purpose)) throw new TypeError("Choose sign in or sign up.");
  const email = core.normalizeEmail(body?.email);
  let name=null,phone=null,countryCode=null;
  if (purpose === "SIGNUP") {
    name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g," ") : "";
    if (name.length < 2 || name.length > 160) throw new TypeError("Enter your full name.");
    // Account creation is independent of the shopping/delivery country.
    // Preserve the existing non-null DB field with a server-owned market default.
    // Never trust a browser-supplied country for account authorization.
    const defaultCountry = (process.env.MARKETPLACE_CUSTOMER_DEFAULT_COUNTRY || "RW").trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(defaultCountry)) throw new TypeError("Marketplace registration is unavailable.");
    const market = customerAuth.resolveCustomerMarket(defaultCountry);
    countryCode = market.countryCode;
    phone = null;
  }
  return { purpose,email,name,phone,countryCode };
}
async function lockEmail(tx,email) {
  await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${"marketplace-customer-otp:"+email}, 0))) lock_row`;
}
async function requestCode(req,res) {
  res.set("Cache-Control","no-store");
  let fields;
  try { fields=validateBody(req.body); } catch(e) { return res.status(400).json({message:e.message,code:"MARKETPLACE_CUSTOMER_OTP_INPUT_INVALID"}); }
  const config=settings();
  if (!config) return res.status(503).json({message:"Email verification is not configured.",code:"MARKETPLACE_CUSTOMER_OTP_NOT_CONFIGURED"});
  let reservation;
  try {
    reservation=await loginProtection.begin({namespace:"marketplace-customer-otp-request",identifier:fields.email,ip:getClientIp(req)});
    const now = new Date();
    const customer = await prisma.marketplaceCustomer.findUnique({where:{email:fields.email}});
    const eligible = fields.purpose === "LOGIN" ? customer?.status === "ACTIVE" : !customer;
    const code = core.generateCode();
    const id = crypto.randomUUID();
    const expiresAt = new Date(now.getTime()+TTL);
    const codeHash = core.hashCode({...fields,id,code,pepper:config.pepper});
    const state = await prisma.$transaction(async tx => {
      await lockEmail(tx,fields.email);
      const previous=await tx.marketplaceCustomerOtpChallenge.findUnique({where:{email:fields.email}});
      if (previous && now.getTime()-previous.lastSentAt.getTime()<COOLDOWN) return "cooldown";
      const inWindow = previous && now.getTime()-previous.windowStartedAt.getTime()<WINDOW;
      const count = inWindow ? previous.requestCount+1 : 1;
      if (count>MAX_SENDS) return "limited";
      await tx.marketplaceCustomerOtpChallenge.upsert({where:{email:fields.email},create:{id,email:fields.email,purpose:fields.purpose,codeHash,expiresAt,attempts:0,consumedAt:eligible?null:now,name:fields.name,phone:fields.phone,countryCode:fields.countryCode,lastSentAt:now,windowStartedAt:inWindow?previous.windowStartedAt:now,requestCount:count},update:{id,purpose:fields.purpose,codeHash,expiresAt,attempts:0,consumedAt:eligible?null:now,name:fields.name,phone:fields.phone,countryCode:fields.countryCode,lastSentAt:now,windowStartedAt:inWindow?previous.windowStartedAt:now,requestCount:count}});
      return eligible?"send":"skip";
    });
    await loginProtection.failed(reservation); reservation=null;
    if (state==="cooldown" || state==="limited") return res.status(429).json({message:"Please wait before requesting another code.",code:"MARKETPLACE_CUSTOMER_OTP_RATE_LIMITED"});
    if (state==="send") {
      let accepted = false;
      try {
        const result=await config.resend.emails.send({from:config.from,to:fields.email,subject:"Your Storvex Marketplace verification code",...withInlineBrandLogo(buildBrandedOtpEmail({code,ttlMinutes:10,purpose:"login"}))});
        accepted=Boolean(!result?.error && result?.data?.id);
      } catch { accepted=false; }
      if (!accepted) {
        await prisma.marketplaceCustomerOtpChallenge.updateMany({where:{email:fields.email,id},data:{consumedAt:new Date()}});
        return res.status(503).json({message:"We could not send the verification code. Try again later.",code:"MARKETPLACE_CUSTOMER_OTP_DELIVERY_FAILED"});
      }
    }
    // Same response shape for eligible and ineligible accounts; receipt is challenge-bound.
    const journeyReceipt=guestJourney.makeReceipt(req.body?.guestJourneys,id,config.pepper);
    return res.json({message:GENERIC,expiresInSeconds:600,journeyReceipt});
  } catch(error) {
    if (reservation) try {await loginProtection.cancelled(reservation);} catch { /* do not mask error */ }
    return reject(res,error);
  }
}
async function verify(req,res) {
  res.set("Cache-Control","no-store");
  let fields;
  try { fields={purpose:req.body?.purpose,email:core.normalizeEmail(req.body?.email)}; if (!["LOGIN","SIGNUP"].includes(fields.purpose)) throw new TypeError("Invalid purpose"); } catch { return res.status(400).json(invalid); }
  const code=typeof req.body?.code==="string"?req.body.code:"";
  if (!/^\d{6}$/.test(code)) return res.status(400).json(invalid);
  const config=settings();
  if (!config) return res.status(503).json({message:"Email verification unavailable.",code:"MARKETPLACE_CUSTOMER_OTP_NOT_CONFIGURED"});
  let reservation;
  try {
    reservation=await loginProtection.begin({namespace:"marketplace-customer-otp-verify",identifier:fields.email,ip:getClientIp(req)});
    const output=await prisma.$transaction(async tx => {
      await lockEmail(tx,fields.email);
      const challenge=await tx.marketplaceCustomerOtpChallenge.findUnique({where:{email:fields.email}});
      const now = new Date();
      if (!challenge || challenge.purpose!==fields.purpose || challenge.consumedAt || challenge.expiresAt<=now || challenge.attempts>=MAX_ATTEMPTS) return null;
      const correct=core.verifyCode({expected:challenge.codeHash,email:fields.email,id:challenge.id,purpose:challenge.purpose,code,pepper:config.pepper});
      await tx.marketplaceCustomerOtpChallenge.update({where:{email:fields.email},data:{attempts:{increment:1},...(correct?{consumedAt:now}:{})}});
      if (!correct) return null;
      let customer;
      if (fields.purpose === "SIGNUP") {
        // Identity attributes are from the original OTP request, never the verify payload.
        const existing=await tx.marketplaceCustomer.findUnique({where:{email:fields.email}});
        if (existing) return null;
        if (!challenge.name || !challenge.countryCode) return null;
        // Old password-login code expects a non-null hash; generate a random, unknown secret.
        const randomPassword=crypto.randomBytes(64).toString("hex");
        const hash=await bcrypt.hash(randomPassword,12);
        customer=await tx.marketplaceCustomer.create({data:{name:challenge.name,email:fields.email,phone:challenge.phone,countryCode:challenge.countryCode,passwordHash:hash,status:"ACTIVE",emailVerifiedAt:now,lastLoginAt:now}});
      } else {
        const existing=await tx.marketplaceCustomer.findUnique({where:{email:fields.email}});
        if (!existing || existing.status!=="ACTIVE") return null;
        await tx.$queryRaw`SELECT 1::int AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${"BA06_V1:"+existing.id},0))) x`;
        const live=await tx.marketplaceCustomer.findUnique({where:{id:existing.id}});
        if(!live||live.status!=="ACTIVE"||live.email!==fields.email)return null;
        customer=await tx.marketplaceCustomer.update({where:{id:existing.id},data:{emailVerifiedAt:live.emailVerifiedAt||now,lastLoginAt:now}});
      }
      return {customer,challengeId:challenge.id};
    });
    if (!output) {await loginProtection.failed(reservation);reservation=null;return res.status(401).json(invalid);}
    const session=await customerAuth.createCustomerSession(req,output.customer);
    await loginProtection.succeeded(reservation);reservation=null;
    // Attribution failure must not break a successful customer sign-in.
    let guestAttribution="not-requested";
    if (typeof req.body?.journeyReceipt === "string") {
      try {
        const count=await guestJourney.claimReceipt(prisma,req.body.journeyReceipt,output.challengeId,output.customer.id);
        guestAttribution=count>0?"associated":"not-associated";
      } catch (error) {
        guestAttribution="unavailable";
        console.warn("Marketplace guest attribution unavailable:",error?.code||error?.name||"unknown");
      }
    }
    return res.json({message:"Signed in.",token:session.token,expiresAt:session.expiresAt,customer:customerAuth.publicCustomer(output.customer),guestAttribution});
  } catch(error) {
    if (reservation) try {await loginProtection.cancelled(reservation);} catch {}
    if (error?.code === "P2002") return res.status(409).json({message:"These details are already associated with another account.",code:"MARKETPLACE_CUSTOMER_CONFLICT"});
    return reject(res,error);
  }
}
module.exports={requestCode,verify};
