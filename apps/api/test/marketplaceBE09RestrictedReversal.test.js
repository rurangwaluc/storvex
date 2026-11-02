"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const sql = fs.readFileSync(
  path.join(
    __dirname,
    "../src/modules/marketplace/marketplaceBE09RestrictedReversal.sql"
  ),
  "utf8"
);

test("requires immutable verified refund evidence", () => {
  assert.match(sql, /MarketplaceBE09VerifiedRefundEvidence/);
  assert.match(sql, /BE09_evidence_immutable/);
  assert.match(sql, /BE09_VERIFIED_REFUND_REQUIRED/);
});

test("serializes all partial refunds per transaction", () => {
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /BE09_REVERSAL_EXCEEDS_PAYMENT/);
});

test("requires an original posted allocation", () => {
  assert.match(sql, /PLATFORM_PAYMENT_ALLOCATION/);
  assert.match(sql, /BE09_POSTED_ORIGINAL_REQUIRED/);
});

test("creates separate immutable reversal journal", () => {
  assert.match(sql, /VERIFIED_REFUND_REVERSAL/);
  assert.match(sql, /PROCESSOR_RECEIVABLE/);
  assert.match(sql, /SELLER_PAYABLE_PENDING/);
  assert.match(sql, /PLATFORM_COMMISSION_PENDING/);
  assert.match(sql, /BE09_REVERSAL_JOURNAL_UNBALANCED/);
});

test("duplicate execution cannot credit twice", () => {
  assert.match(sql, /BE09_REVERSAL_REFERENCE_CONFLICT/);
  assert.match(sql, /'DUPLICATE'::text/);
});

test("settled seller funds cannot be silently reversed", () => {
  assert.match(sql, /BE09_SETTLEMENT_REVIEW_REQUIRED/);
});

test("no public execution and no login provisioning", () => {
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /OWNER TO storvex_marketplace_ledger_owner/);
  assert.match(sql, /TO be08_restricted_executor/);
  assert.doesNotMatch(sql, /^\s*CREATE ROLE\b/gim);
  assert.doesNotMatch(sql, /GRANT EXECUTE.*TO PUBLIC/);
});

test("evidence table has forced row security", () => {
  assert.match(sql, /FORCE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\."MarketplaceBE09VerifiedRefundEvidence"/);
});

test("settlement lookup uses restricted read-only authority", () => {
  assert.match(
    sql,
    /GRANT SELECT ON public\."MarketplaceSettlementItem"\s+TO storvex_marketplace_ledger_owner/
  );

  assert.doesNotMatch(
    sql,
    /GRANT (?:INSERT|UPDATE|DELETE|ALL) ON public\."MarketplaceSettlementItem"/
  );
});
