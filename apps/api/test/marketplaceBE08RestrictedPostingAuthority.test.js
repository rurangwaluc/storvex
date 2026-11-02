"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(
  __dirname,
  "../src/modules/marketplace"
);

const sql = fs.readFileSync(
  path.join(root, "marketplaceBE08RestrictedPostingAuthority.sql"),
  "utf8"
);

const source = fs.readFileSync(
  path.join(root, "marketplacePostVerifiedPaymentRealSchemaDraft.sql"),
  "utf8"
);

test("posting keeps both row locks", () => {
  assert.equal((sql.match(/FOR UPDATE;/g) || []).length, 2);
  assert.equal((source.match(/FOR UPDATE;/g) || []).length, 2);
});

test("protected owner executes a fixed function", () => {
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(
    sql,
    /OWNER TO storvex_marketplace_ledger_owner/
  );
  assert.match(
    sql,
    /TO be08_restricted_executor/
  );
});

test("no public execution permission", () => {
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION[\s\S]*?FROM PUBLIC/
  );
  assert.doesNotMatch(
    sql,
    /GRANT EXECUTE[\s\S]*?TO PUBLIC/i
  );
});

test("source evidence has forced RLS", () => {
  assert.match(
    sql,
    /MarketplaceVerifiedTransaction"[\s\S]*?FORCE ROW LEVEL SECURITY/
  );
  assert.match(
    sql,
    /MarketplacePaymentIntent"[\s\S]*?FORCE ROW LEVEL SECURITY/
  );
});

test("source mutation is rejected", () => {
  assert.match(sql, /BE08_VERIFIED_SOURCE_IMMUTABLE/);
  assert.match(sql, /BEFORE UPDATE OR DELETE/);
});

test("no live activation or login provisioning", () => {
  assert.doesNotMatch(sql, /CREATE ROLE[\s\S]*LOGIN/i);
  assert.doesNotMatch(sql, /ALTER ROLE[\s\S]*LOGIN/i);
  assert.doesNotMatch(sql, /GRANT ALL PRIVILEGES/i);
});
