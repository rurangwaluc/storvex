"use strict";
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sql=fs.readFileSync(path.resolve(__dirname,'../../../prisma/migrations/20261114183000_marketplace_m3_seller_verified_authority/migration.sql'),'utf8');
test('existing seller activation constraints never relaxed',()=>{
 assert.doesNotMatch(sql,/DROP\s+CONSTRAINT|ALTER\s+CONSTRAINT|DISABLE\s+TRIGGER/i);
 assert.match(sql,/"splitCheckoutEnabled"=false/);
 assert.match(sql,/"payoutEnabled"=false/);
 assert.match(sql,/"financialOperationsEnabled"=false/);
});
test('reader is attempt-bound and checks tenant, policy, stock and provider provenance',()=>{
 for(const phrase of ['a.id=p_attempt_id','a."checkoutReference"=p_reference','e."tenantId"=s."tenantId"',
 'e."commissionPolicyId"=i."commissionPolicyId"','"rateBps"=300',
 'e."providerBusinessIdentityVerified"=true','e."destinationVerified"=true',
 'rr."releasedAt" IS NULL','rr."completedAt" IS NULL','e."providerCheckedAt"',
 'M3_AUTHORITY_NOT_VERIFIED']) assert.ok(sql.includes(phrase),phrase);
});
test('no payment, posting or payout switch enabled',()=>{
 assert.doesNotMatch(sql,/SET\s+"?(?:splitCheckoutEnabled|payoutEnabled|financialOperationsEnabled)"?\s*=\s*true/i);
 assert.match(sql,/'postingAuthorized',false/);
 assert.match(sql,/'payoutAuthorized',false/);
});
test('evidence is immutable and no writer grant exists',()=>{
 assert.match(sql,/M3_authority_no_update_delete/);
 assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
 assert.match(sql,/FORCE ROW LEVEL SECURITY/);
 assert.doesNotMatch(sql,/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\b/i);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION public\."marketplaceBuyerReadAuthorizedSellerSplitEvidence"/);
});
