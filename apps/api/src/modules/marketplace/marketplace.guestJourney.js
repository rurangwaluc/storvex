"use strict";
// A journey credential is a bearer capability, not proof of a human identity.
// Only the verified OTP flow with explicit buyer opt-in may claim it.
const crypto = require("node:crypto");
const TTL = 30 * 60 * 1000;
const MAX_JOURNEYS = 12;
const PREFIX = "gj1_";
function secret() {
  const value = process.env.RETAIL_EMAIL_LOGIN_PEPPER;
  return typeof value === "string" && Buffer.byteLength(value) >= 32 ? value : null;
}
function mac(scope, body, key) {
  return crypto.createHmac("sha256", key).update("storvex:guest-journey:v1:"+scope+":"+body).digest("base64url");
}
function seal(scope, obj, key) {
  const body = Buffer.from(JSON.stringify(obj)).toString("base64url");
  return body+"."+mac(scope,body,key);
}
function open(scope, token, key, max=16384) {
  if (!key || typeof token !== "string" || token.length > max || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const [body, sig] = token.split(".");
  const expected=mac(scope,body,key);
  if (!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected))) return null;
  try { return JSON.parse(Buffer.from(body,"base64url").toString("utf8")); } catch { return null; }
}
function readJourney(token, key=secret(), now=Date.now()) {
  const obj=open("event",token,key,1024);
  if (!obj || typeof obj.tenant !== "string" || !obj.tenant || obj.tenant.length > 160 || !/^[a-f0-9]{64}$/.test(obj.nonce||"") || !Number.isSafeInteger(obj.issued) || obj.issued > now || now >= obj.issued+TTL) return null;
  return {...obj, expiresAt:obj.issued+TTL, visitorId:PREFIX+crypto.createHash("sha256").update(token).digest("hex"), token};
}
function issueJourney(tenant,key=secret(),now=Date.now()) {
  if (!key) return null;
  return readJourney(seal("event",{tenant,nonce:crypto.randomBytes(32).toString("hex"),issued:now},key),key,now);
}
function makeReceipt(tokens, challengeId, key=secret(), now=Date.now()) {
  if (!key || !Array.isArray(tokens) || tokens.length > MAX_JOURNEYS) return null;
  const valid=[...new Set(tokens.filter(t=>typeof t==="string"))].filter(t=>readJourney(t,key,now));
  return valid.length ? seal("otp",{challengeId,tokens:valid,issued:now},key) : null;
}
function readReceipt(receipt, challengeId, key=secret(), now=Date.now()) {
  const obj=open("otp",receipt,key);
  if (!obj || obj.challengeId!==challengeId || !Number.isSafeInteger(obj.issued) || obj.issued>now || now>=obj.issued+10*60*1000 || !Array.isArray(obj.tokens) || obj.tokens.length>MAX_JOURNEYS) return [];
  return [...new Set(obj.tokens)].map(t=>readJourney(t,key,now)).filter(Boolean).sort((a,b)=>a.visitorId.localeCompare(b.visitorId));
}
async function lockJourney(tx, journey) {
  const lock="marketplace-guest-journey:"+journey.visitorId;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock},0))::text AS locked`;
}
async function wasClaimed(tx, j) {
  const rows=await tx.$queryRaw`SELECT EXISTS(SELECT 1 FROM "MarketplaceAnalyticsEvent" WHERE "tenantId"=${j.tenant} AND "visitorId"=${j.visitorId} AND ("marketplaceCustomerId" IS NOT NULL OR metadata->>'_guestClaimed'='true')) AS claimed`;
  return rows[0].claimed;
}
async function claimJourney(tx,j,customerId) {
  await lockJourney(tx,j);
  const now=Date.now();
  if (now>=j.expiresAt || await wasClaimed(tx,j)) return 0;
  // Keep the one-way claim marker even if the customer FK later becomes NULL.
  // No payment/order updates and no legacy visitor identifiers are touched.
  return tx.$executeRaw`UPDATE "MarketplaceAnalyticsEvent" SET "marketplaceCustomerId"=${customerId}, metadata=COALESCE(metadata,'{}'::jsonb)||'{"_guestClaimed":true}'::jsonb WHERE "tenantId"=${j.tenant} AND "visitorId"=${j.visitorId} AND "marketplaceCustomerId" IS NULL AND "occurredAt">=(${new Date(j.issued).toISOString()}::text::timestamptz AT TIME ZONE 'UTC') AND "occurredAt"<=(${new Date(Math.min(now,j.expiresAt)).toISOString()}::text::timestamptz AT TIME ZONE 'UTC')`;
}
async function claimReceipt(prisma, receipt, challengeId, customerId) {
  const journeys=readReceipt(receipt,challengeId);
  if (!journeys.length) return 0;
  return prisma.$transaction(async tx=>{
    let count=0;
    for (const j of journeys) count+=await claimJourney(tx,j,customerId);
    return count;
  },{isolationLevel:"ReadCommitted",timeout:10000});
}
module.exports={TTL,MAX_JOURNEYS,PREFIX,readJourney,issueJourney,makeReceipt,readReceipt,lockJourney,wasClaimed,claimJourney,claimReceipt};
