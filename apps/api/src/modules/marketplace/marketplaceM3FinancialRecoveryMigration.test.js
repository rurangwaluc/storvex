'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sql=fs.readFileSync(path.join(__dirname,
  '../../../prisma/migrations/20261114233000_marketplace_m3_financial_recovery_queue/migration.sql'),'utf8');
const acceptance=fs.readFileSync(path.join(__dirname,
  '../../../prisma/review-proposals/marketplace-m3-gate1-acceptance.sql'),'utf8');

test('migration is isolated-clone and administrator guarded',()=>{
  assert.match(sql,/current_user<>'postgres'/);
  assert.match(sql,/\^storvex_m3_accept_\[0-9_\]\+\$/);
});
test('pending attempt queue admission is server-derived and idempotent',()=>{
  assert.match(sql,/CREATE FUNCTION public\."marketplaceM3EnqueueAttemptVerification"/);
  assert.match(sql,/a\."providerTransactionId" ~ '\^\[1-9\]\[0-9\]\{0,18\}\$'/);
  assert.match(sql,/"commissionRateBps"=300/);
  assert.match(sql,/ON CONFLICT \("tenantId",kind,"recordId"\) DO NOTHING/);
});
test('does not replace shared WEB-05 completion contract',()=>{
  assert.doesNotMatch(sql,/CREATE OR REPLACE FUNCTION public\."marketplaceWeb05CompleteVerification"/);
  assert.match(sql,/Do not replace marketplaceWeb05CompleteVerification/);
});
test('ordinary application role gains no financial function or ledger write',()=>{
  assert.match(sql,/has_function_privilege\('storvex_user'/);
  assert.match(sql,/has_table_privilege\('storvex_user','public\."MarketplaceLedgerEvent"','INSERT'\)/);
  assert.match(sql,/has_table_privilege\('storvex_user','public\."MarketplaceLedgerEntry"','INSERT'\)/);
  assert.doesNotMatch(sql,/GRANT\s+(?:EXECUTE|INSERT|UPDATE|DELETE)[\s\S]*?TO storvex_user/i);
});
test('repairs the precise owner-derived ledger privilege without weakening RLS',()=>{
  assert.match(sql,/ALTER TABLE public\."MarketplaceLedgerEvent" OWNER TO storvex_marketplace_ledger_owner/);
  assert.match(sql,/ALTER TABLE public\."MarketplaceLedgerEntry" OWNER TO storvex_marketplace_ledger_owner/);
  assert.match(sql,/ALTER FUNCTION public\."marketplaceLedgerEventGuard"\(\) OWNER TO storvex_marketplace_ledger_owner/);
  assert.match(sql,/ALTER FUNCTION public\."marketplaceLedgerEntryGuard"\(\) OWNER TO storvex_marketplace_ledger_owner/);
  assert.match(sql,/REVOKE ALL ON public\."MarketplaceLedgerEvent",public\."MarketplaceLedgerEntry"\s+FROM storvex_user/);
  assert.match(sql,/NOT relrowsecurity OR NOT relforcerowsecurity/g);
  assert.doesNotMatch(sql,/DISABLE ROW LEVEL SECURITY|NO FORCE ROW LEVEL SECURITY/i);
});
test('protected ledger owner remains NOLOGIN, non-privileged and membership-free',()=>{
  assert.match(sql,/rolname='storvex_marketplace_ledger_owner'[\s\S]*?NOT rolcanlogin[\s\S]*?NOT rolsuper[\s\S]*?NOT rolbypassrls/);
  assert.match(sql,/pg_auth_members[\s\S]*?r\.rolname='storvex_marketplace_ledger_owner'/);
});
test('acceptance is pinned to the exact clone and cannot reconnect elsewhere',()=>{
  assert.match(acceptance,/current_database\(\) = 'storvex_m3_accept_1794654862_22898'/);
  assert.match(acceptance,/current_user = 'postgres'/);
  assert.match(acceptance,/\\set ON_ERROR_STOP on/);
  assert.doesNotMatch(acceptance,/^\\(?:connect|c)\s/m);
  assert.match(acceptance,/M3_GATE1_PARTIAL_INSTALL_REQUIRES_REVIEW/);
});
