'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const sql=readFileSync(join(__dirname,'../../../prisma/migrations/20261114230000_marketplace_m3_webhook_provider_identity/migration.sql'),'utf8');
test('provider identity migration remains isolated and least privileged',()=>{
 assert.match(sql,/M3_ISOLATED_ACCEPTANCE_DB_REQUIRED/);
 assert.match(sql,/GRANT UPDATE \("providerTransactionId"\)/);
 assert.match(sql,/has_table_privilege\('storvex_marketplace_m3_webhook_reader',[\s\S]*'UPDATE'\)/);
 assert.doesNotMatch(sql,/GRANT\s+UPDATE\s*(?:\([^)]*\))?\s+ON[^;]+TO\s+storvex_marketplace_m3_webhook_reader/i);
});
test('provider identity binding is immutable and idempotent',()=>{
 assert.match(sql,/FOR UPDATE OF a/);
 assert.match(sql,/"providerTransactionId" IS NULL/);
 assert.match(sql,/IS DISTINCT FROM p_provider_transaction_id::text/);
 assert.match(sql,/Queue eligibility is independently rechecked/);
 assert.doesNotMatch(sql,/marketplaceWeb05LoadExpected/);
});
test('webhook financial claims cannot enter the SQL contract',()=>{
 const signature=sql.match(/CREATE FUNCTION public\."marketplaceM3BindWebhookQueueCandidate"\(([\s\S]*?)\) RETURNS jsonb/);
 assert(signature);
 assert.match(signature[1],/p_reference text, p_provider_transaction_id bigint/);
 for(const untrusted of ['amount','currency','status','tenant','commission','seller'])
  assert.doesNotMatch(signature[1],new RegExp(`p_${untrusted}`));
});
