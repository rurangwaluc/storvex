"use strict";
const crypto = require("node:crypto");
const PURPOSE = "STORVEX_MARKETPLACE_CUSTOMER_OTP_V1";
function normalizeEmail(input) {
  const email = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new TypeError("Valid email required.");
  return email;
}
function strongSecret(pepper) {
  if (typeof pepper !== "string" || Buffer.byteLength(pepper) < 32) throw new Error("Strong marketplace OTP pepper required.");
  return pepper;
}
function generateCode() { return crypto.randomInt(0, 1000000).toString().padStart(6,"0"); }
function hashCode({ email, id, code, purpose, pepper }) {
  strongSecret(pepper);
  if (!/^[0-9]{6}$/.test(code) || !/^[0-9a-f-]{36}$/i.test(id) || !["LOGIN","SIGNUP"].includes(purpose)) throw new TypeError("Invalid OTP challenge.");
  return crypto.createHmac("sha256", pepper).update(JSON.stringify({scope:PURPOSE,email:normalizeEmail(email),id,purpose,code})).digest("hex");
}
function verifyCode({ expected, ...fields }) {
  if (!/^[a-f0-9]{64}$/i.test(expected || "") || !/^[0-9]{6}$/.test(fields.code || "")) return false;
  return crypto.timingSafeEqual(Buffer.from(expected,"hex"),Buffer.from(hashCode(fields),"hex"));
}
module.exports = { normalizeEmail, strongSecret, generateCode, hashCode, verifyCode };
