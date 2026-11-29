'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const sql=fs.readFileSync(path.join(__dirname,
  '../../../prisma/migrations/20261115100000_marketplace_buyer_test_checkout_current_host/migration.sql'),'utf8');

test('TEST checkout confirmation accepts only exact Flutterwave checkout origins',()=>{
  assert.match(sql,/checkout\[\.\]flutterwave\[\.\]com\/v3\/hosted\/pay/);
  assert.match(sql,/checkout-v2\[\.\]dev-flutterwave\[\.\]com\/pay/);
  assert.doesNotMatch(sql,/flutterwave\[\.\]com\[\^/);
  assert.doesNotMatch(sql,/https:\/\/\[\^\/\]/);
});

test('migration preserves claimed-only confirmation and quarantined records',()=>{
  assert.match(sql,/v_session\."state"<>'CLAIMED'/);
  assert.doesNotMatch(sql,/state"='QUARANTINED'[\s\S]*UPDATE/);
  assert.doesNotMatch(sql,/DELETE FROM public\."MarketplaceBuyerTestCheckoutSession"/);
});

test('migration preserves restricted owner and denies table access and PUBLIC execute',()=>{
  assert.match(sql,/r\.rolname = 'storvex_marketplace_checkout_owner'/);
  assert.doesNotMatch(sql,/ALTER FUNCTION[\s\S]*OWNER TO/);
  assert.match(sql,/DIRECT_SESSION_TABLE_ACCESS/);
  assert.match(sql,/REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC/);
  assert.match(sql,/GRANT EXECUTE ON FUNCTION[\s\S]*storvex_marketplace_checkout_test/);
});

test('migration can only run as the function owner on local TEST or an isolated M3 clone',()=>{
  assert.match(sql,/current_database\(\) <> 'storvex_local'/);
  assert.match(sql,/\^storvex_m3_accept_/);
  assert.match(sql,/current_user <> 'storvex_marketplace_checkout_owner'/);
  assert.doesNotMatch(sql,/TEST_DATABASE_ADMIN_REQUIRED/);
});
