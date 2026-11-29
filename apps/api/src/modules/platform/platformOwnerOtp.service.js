"use strict";
const crypto = require("node:crypto");
const prisma = require("../../config/database");
const { sendEmailOtp } = require("../notifications/email.provider");
const { signPlatformToken, publicPlatformUser } = require("./platform.auth.controller");
const { getClientIp } = require("../../lib/security/clientIp");

const GENERIC = "If this is an eligible Platform Owner email, a sign-in code will be sent.";
const TTL_MINUTES = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const enabled = () => process.env.PLATFORM_OWNER_OTP_ENABLED === "true";
function pepper() {
  const key = process.env.PLATFORM_OWNER_OTP_PEPPER || "";
  if (key.length < 40) throw new Error("PLATFORM_OWNER_OTP_PEPPER_NOT_CONFIGURED");
  return key;
}
function digest(value) {
  return crypto.createHmac("sha256", pepper()).update(value).digest("hex");
}
function emailOf(v) { return typeof v === "string" ? v.trim().toLowerCase() : ""; }
function generic(res) { return res.status(200).set("Cache-Control", "no-store").json({ message: GENERIC }); }
function serviceFailure(res) { return res.status(503).set("Cache-Control", "no-store").json({ code: "PLATFORM_OTP_UNAVAILABLE", message: "Sign-in is temporarily unavailable." }); }

async function requestOtp(req,res) {
  res.set("Cache-Control", "no-store");
  if (!enabled()) return serviceFailure(res);
  const email = emailOf(req.body?.email);
  if (!EMAIL_RE.test(email) || email.length > 254 || Object.keys(req.body || {}).some(k=>k!=="email")) return res.status(400).json({ code: "PLATFORM_OTP_REQUEST_INVALID" });
  let secret;
  try { secret = pepper(); } catch { return serviceFailure(res); }
  if (process.env.NODE_ENV === "production" && ["DEV_EMAIL_OTP_ECHO","DEV_OTP_ECHO"].some(k=>process.env[k]==="true")) return serviceFailure(res);
  const ip = String(getClientIp(req) || "unknown");
  const ipHash = digest("ip:" + ip);
  const emailHash = digest("mail:" + email);
  try {
    // Lock across processes and cap 10 requests per 15 minutes for both IP and email.
    const permit = await prisma.$transaction(async tx => {
      for (const key of [ipHash,emailHash].sort()) {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${key}))`;
      }
      for (const key of [ipHash,emailHash]) {
        const rows = await tx.$queryRaw`SELECT "requests", "windowStart" FROM public."PlatformOwnerOtpThrottle" WHERE "keyHash"=${key} FOR UPDATE`;
        const fresh = !rows.length || Date.now()-new Date(rows[0].windowStart).getTime() >= 15*60000;
        const count = fresh ? 1 : rows[0].requests+1;
        if (count > 10) return false;
        await tx.$executeRaw`INSERT INTO public."PlatformOwnerOtpThrottle" ("keyHash","windowStart","requests") VALUES (${key},now(),1) ON CONFLICT ("keyHash") DO UPDATE SET "requests"=${count}, "windowStart"=CASE WHEN ${fresh} THEN now() ELSE "PlatformOwnerOtpThrottle"."windowStart" END`;
      }
      return true;
    });
    if (!permit) return generic(res);
    const user = await prisma.platformUser.findUnique({where:{email}, select:{id:true,email:true,role:true,isActive:true}});
    if (!user || !user.isActive || user.role !== "PLATFORM_OWNER") return generic(res);
    const id = crypto.randomUUID();
    const code = String(crypto.randomInt(0,1_000_000)).padStart(6,"0");
    const hash = digest("otp:"+id+":"+user.id+":"+code);
    const staged = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${user.id}))`;
      const latest = await tx.$queryRaw`SELECT "resendAfter" FROM public."PlatformOwnerOtpChallenge" WHERE "platformUserId"=${user.id} AND "consumedAt" IS NULL ORDER BY "createdAt" DESC LIMIT 1 FOR UPDATE`;
      if (latest.length && new Date(latest[0].resendAfter).getTime() > Date.now()) return false;
      await tx.$executeRaw`UPDATE public."PlatformOwnerOtpChallenge" SET "consumedAt"=now() WHERE "platformUserId"=${user.id} AND "consumedAt" IS NULL`;
      await tx.$executeRaw`INSERT INTO public."PlatformOwnerOtpChallenge" ("id","platformUserId","email","codeHash","expiresAt","resendAfter") VALUES (${id},${user.id},${email},${hash},now()+interval '5 minutes',now()+interval '60 seconds')`;
      return true;
    });
    if (!staged) return generic(res);
    const delivery = await sendEmailOtp({to:user.email,code,ttlMinutes:TTL_MINUTES});
    if (!delivery?.sent) {
      await prisma.$executeRaw`UPDATE public."PlatformOwnerOtpChallenge" SET "consumedAt"=now() WHERE "id"=${id} AND "consumedAt" IS NULL`;
      return serviceFailure(res);
    }
    return generic(res);
  } catch(e) { console.error("Platform OTP request unavailable",e?.code||e?.name); return serviceFailure(res); }
}

async function verifyOtp(req,res) {
  res.set("Cache-Control", "no-store");
  if (!enabled()) return serviceFailure(res);
  const email=emailOf(req.body?.email), code=req.body?.code;
  if (!EMAIL_RE.test(email) || email.length > 254 || typeof code!=="string" || !/^\d{6}$/.test(code) || Object.keys(req.body || {}).some(k=>!["email","code"].includes(k))) return res.status(400).json({code:"PLATFORM_OTP_VERIFY_INVALID"});
  try {
    pepper();
    const result = await prisma.$transaction(async tx => {
      const userRows=await tx.$queryRaw`SELECT id,email,role,"isActive" FROM public.platform_users WHERE lower(email)=${email} FOR UPDATE`;
      const user=userRows[0];
      if (!user || !user.isActive || user.role!=="PLATFORM_OWNER") return null;
      const rows=await tx.$queryRaw`SELECT "id","codeHash","attempts","expiresAt" FROM public."PlatformOwnerOtpChallenge" WHERE "platformUserId"=${user.id} AND "consumedAt" IS NULL ORDER BY "createdAt" DESC LIMIT 1 FOR UPDATE`;
      const c=rows[0];
      if (!c || c.attempts>=5 || new Date(c.expiresAt).getTime()<=Date.now()) return null;
      const actual=Buffer.from(digest("otp:"+c.id+":"+user.id+":"+code),"hex");
      const expected=Buffer.from(c.codeHash,"hex");
      const matches=expected.length===actual.length && crypto.timingSafeEqual(expected,actual);
      if (!matches) {
        await tx.$executeRaw`UPDATE public."PlatformOwnerOtpChallenge" SET "attempts"="attempts"+1,"consumedAt"=CASE WHEN "attempts"+1>=5 THEN now() ELSE NULL END WHERE "id"=${c.id}`;
        return null;
      }
      await tx.$executeRaw`UPDATE public."PlatformOwnerOtpChallenge" SET "consumedAt"=now() WHERE "id"=${c.id}`;
      await tx.$executeRaw`UPDATE public.platform_users SET "lastLoginAt"=now() WHERE id=${user.id}`;
      return user.id;
    });
    if (!result) return res.status(401).json({code:"PLATFORM_OTP_INVALID",message:"Invalid or expired code."});
    const user=await prisma.platformUser.findUnique({where:{id:result},select:{id:true,name:true,email:true,role:true,isActive:true,createdAt:true,updatedAt:true,lastLoginAt:true}});
    if (!user || !user.isActive || user.role!=="PLATFORM_OWNER") return res.status(401).json({code:"PLATFORM_OTP_INVALID",message:"Invalid or expired code."});
    const token=signPlatformToken(user);
    return res.json({message:"Platform sign-in successful",token,platformUser:publicPlatformUser(user)});
  } catch(e) {console.error("Platform OTP verification unavailable",e?.code||e?.name);return serviceFailure(res);}
}
module.exports={requestOtp,verifyOtp};
