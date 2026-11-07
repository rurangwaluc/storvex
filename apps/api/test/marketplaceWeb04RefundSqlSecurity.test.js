"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sql = fs.readFileSync(path.resolve(__dirname,"../prisma/review-proposals/marketplace-web04-buyer-refund-read.sql"),"utf8");
test("WEB-04 refund SQL is review-only and SECURITY DEFINER with private search_path",()=>{
 assert.match(sql,/REVIEW PROPOSAL ONLY/);
 assert.match(sql,/SECURITY DEFINER/);
 assert.match(sql,/SET search_path = pg_catalog, pg_temp/);
 assert.match(sql,/REVOKE ALL ON FUNCTION .* FROM PUBLIC/);
});
test("WEB-04 refund SQL binds order tenant through intent, transaction, attempt and refund",()=>{
 for(const s of ['i."tenantId" = v_order."tenantId"','t."tenantId" = v_order."tenantId"','a."tenantId"=v_order."tenantId"','f."tenantId" = v_order."tenantId"']) assert.ok(sql.includes(s),s);
});
test("WEB-04 refund SQL requires independently verified payment attempt",()=>{
 for(const s of ["v_attempt.status <> 'VERIFIED'",'v_attempt."verifiedAt" IS NULL','v_attempt.provider IS DISTINCT FROM v_tx.provider','v_attempt."providerTransactionId" IS DISTINCT FROM v_tx."providerTransactionId"']) assert.ok(sql.includes(s),s);
});
test("WEB-04 refund SQL fails closed on ambiguous or incompatible financial evidence",()=>{
 for(const s of ["IF v_count > 1 THEN RETURN 'UNAVAILABLE'",'v_refund.amount > v_tx.amount','EXCEPTION WHEN OTHERS']) assert.ok(sql.includes(s),s);
});
