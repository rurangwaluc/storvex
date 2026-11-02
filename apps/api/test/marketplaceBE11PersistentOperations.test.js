"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.resolve(
    __dirname,
    "../src/modules/marketplace/marketplaceBE11PersistentOperations.sql"
  ),
  "utf8"
);

test("persistent audit and alert evidence are append-only", () => {
  assert.match(sql, /MarketplaceBE11OperationalAudit/);
  assert.match(sql, /MarketplaceBE11OperationalAlert/);
  assert.match(sql, /BEFORE UPDATE OR DELETE/g);
  assert.match(sql, /marketplaceBE11Immutable/);
});

test("operational evidence uses forced row-level security", () => {
  assert.equal(
    [...sql.matchAll(/FORCE ROW LEVEL SECURITY/g)].length,
    2
  );
  assert.match(sql, /REVOKE ALL ON TABLE/);
});

test("operational evidence grants no financial execution", () => {
  assert.doesNotMatch(
    sql,
    /GRANT EXECUTE ON FUNCTION/
  );

  assert.doesNotMatch(
    sql,
    /GRANT\s+(?:UPDATE|DELETE)\s+ON TABLE/
  );

  assert.doesNotMatch(
    sql,
    /TO storvex_user/
  );
});

test("operational records contain no financial credentials", () => {
  assert.doesNotMatch(
    sql,
    /"bankAccount"|"apiSecret"|"providerPayload"|"accessToken"/
  );
});
