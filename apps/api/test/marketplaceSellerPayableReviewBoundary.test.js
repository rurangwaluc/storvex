"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createSellerPayableReviewBoundary,
} = require("../src/modules/marketplace/marketplaceSellerPayableReviewBoundary");

function boundary() {
  return createSellerPayableReviewBoundary({
    serverConfiguredAccountCode: "TEST_ONLY_PAYABLE",
  });
}

test("server-side account configuration is mandatory", () => {
  assert.throws(
    () => createSellerPayableReviewBoundary(),
    /serverConfiguredAccountCode/
  );
});

test("request cannot supply its own payable account code", async () => {
  await assert.rejects(
    boundary().read({
      tenantId: "tenant-a",
      requestId: "request-a",
      sellerPayableAccountCode: "ATTACKER_ACCOUNT",
    }),
    /Unexpected read parameter/
  );
});

test("request cannot inject authorization flags", async () => {
  await assert.rejects(
    boundary().read({
      tenantId: "tenant-a",
      requestId: "request-a",
      settlementApprovalAllowed: true,
    }),
    /Unexpected read parameter/
  );
});

test("missing tenant or request is rejected", async () => {
  await assert.rejects(
    boundary().read({requestId: "request-a"}),
    /tenantId/
  );

  await assert.rejects(
    boundary().read({tenantId: "tenant-a"}),
    /requestId/
  );
});

test("invalid Prisma transaction fails closed", async () => {
  await assert.rejects(
    boundary().read({
      tx: {},
      tenantId: "tenant-a",
      requestId: "request-a",
    }),
    /Prisma transaction/
  );
});

test("reader scopes queries to tenant and request", async () => {
  let ledgerQuery;
  let policyQuery;

  const tx = {
    marketplaceLedgerEvent: {
      async findMany(query) {
        ledgerQuery = query;
        return [];
      },
    },
    marketplaceCommissionPolicy: {
      async findMany(query) {
        policyQuery = query;
        return [];
      },
    },
  };

  await assert.rejects(
    boundary().read({
      tx,
      tenantId: "tenant-a",
      requestId: "request-a",
    }),
    /No posted ledger evidence/
  );

  assert.equal(ledgerQuery.where.tenantId, "tenant-a");
  assert.equal(ledgerQuery.where.requestId, "request-a");
  assert.equal(ledgerQuery.where.status, "POSTED");
  assert.equal(policyQuery, undefined);
});

test("review boundary provides no execution methods", () => {
  const instance = boundary();

  assert.deepEqual(Object.keys(instance), ["read"]);
  assert.equal(instance.post, undefined);
  assert.equal(instance.settle, undefined);
  assert.equal(instance.payout, undefined);
});
