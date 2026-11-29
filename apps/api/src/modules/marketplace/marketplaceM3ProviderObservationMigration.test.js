'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
const sql=fs.readFileSync(path.resolve(__dirname,'../../../prisma/migrations/20261114190000_marketplace_m3_provider_observation/migration.sql'),'utf8');
test('observation writer cannot produce verified evidence',()=>{assert.match(sql,/false,false,false,false,true,'REVIEW_ONLY'/);assert.match(sql,/e\.status='REVIEW_ONLY'/);assert.doesNotMatch(sql,/SET\s+"?status"?\s*=\s*'VERIFIED'/i)});
test('writer bound to committed attempt and owner; no client seller inputs',()=>{assert.match(sql,/a\."checkoutReference"=p_reference/);assert.match(sql,/s\."tenantId"=a\."tenantId"/);assert.match(sql,/p\."tenantId"=a\."tenantId"/);assert.match(sql,/i\."commissionRateBps"=300/)});
test('restricted no-login owner role, no checkout writer privilege',()=>{assert.match(sql,/NOT rolcanlogin/);assert.match(sql,/REVOKE ALL ON FUNCTION/);assert.match(sql,/TO storvex_marketplace_seller_draft_owner/);assert.doesNotMatch(sql,/TO storvex_marketplace_checkout_test/)});
