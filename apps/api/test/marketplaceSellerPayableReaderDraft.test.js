"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  readSellerPayableDraft,
} = require(
  "../src/modules/marketplace/marketplaceSellerPayableReaderDraft"
);

const date = new Date("2026-10-30T09:00:00.000Z");

function policy(overrides = {}) {
  return {
    tenantId: "seller-a",
    countryCode: "RW",
    currency: "RWF",
    commissionBase: "ITEM_SUBTOTAL",
    status: "APPROVED",
    version: 1,
    rateBps: 500,
    approvedAt: date,
    approvedByPlatformUserId: "platform-owner",
    ...overrides,
  };
}

function event(overrides = {}) {
  return {
    id: "event-a",
    tenantId: "seller-a",
    requestId: "order-a",
    eventReference: "posted-event-a",
    currency: "RWF",
    status: "POSTED",
    postedAt: date,
    createdAt: date,
    entries: [
      {
        id: "entry-a",
        eventId: "event-a",
        tenantId: "seller-a",
        accountCode: "SELLER_PAYABLE_TEST",
        side: "CREDIT",
        amount: 900n,
      },
      {
        id: "entry-b",
        eventId: "event-a",
        tenantId: "seller-a",
        accountCode: "CLEARING_TEST",
        side: "DEBIT",
        amount: 900n,
      },
    ],
    ...overrides,
  };
}

function makeTx({
  events = [event()],
  policies = [policy()],
} = {}) {
  const calls = [];

  return {
    calls,
    marketplaceLedgerEvent: {
      async findMany(args) {
        calls.push(["ledger", args]);
        return events;
      },
    },
    marketplaceCommissionPolicy: {
      async findMany(args) {
        calls.push(["policy", args]);
        return policies;
      },
    },
  };
}

const input = tx => ({
  tx,
  tenantId: "seller-a",
  requestId: "order-a",
  sellerPayableAccountCode: "SELLER_PAYABLE_TEST",
});

test("exact payable calculated from transaction results", async () => {
  const tx = makeTx();
  const result = await readSellerPayableDraft(input(tx));

  assert.equal(result.payable, 900n);
  assert.equal(result.requestId, "order-a");
  assert.equal(result.evidenceEntryCount, 2);
  assert.equal(result.authoritativeEvidenceVerified, false);
  assert.equal(result.settlementApprovalAllowed, false);
  assert.equal(result.payoutAllowed, false);
  assert.equal(tx.calls.length, 2);
});

test("ledger query scoped by tenant request and posted status", async () => {
  const tx = makeTx();
  await readSellerPayableDraft(input(tx));

  assert.deepEqual(tx.calls[0][1].where, {
    tenantId: "seller-a",
    requestId: "order-a",
    currency: "RWF",
    status: "POSTED",
  });
});

test("approved policy query scoped to tenant", async () => {
  const tx = makeTx();
  await readSellerPayableDraft(input(tx));

  assert.equal(tx.calls[1][1].where.tenantId, "seller-a");
  assert.equal(tx.calls[1][1].where.status, "APPROVED");
});

test("missing posted events rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input(makeTx({ events: [] }))),
    /No posted ledger/
  );
});

test("missing approved policy rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input(makeTx({ policies: [] }))),
    /Unambiguous/
  );
});

test("ambiguous approved policies rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input(makeTx({
      policies: [policy(), policy({ version: 2 })],
    }))),
    /Unambiguous/
  );
});

test("cross-tenant returned event rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input(makeTx({
      events: [event({ tenantId: "seller-b" })],
    }))),
    /Invalid posted ledger/
  );
});

test("cross-request returned event rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input(makeTx({
      events: [event({ requestId: "order-b" })],
    }))),
    /Invalid posted ledger/
  );
});

test("draft event returned by provider rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input(makeTx({
      events: [event({ status: "DRAFT" })],
    }))),
    /Invalid posted ledger/
  );
});

test("cross-tenant policy rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input(makeTx({
      policies: [policy({ tenantId: "seller-b" })],
    }))),
    /Invalid approved policy/
  );
});

test("cross-tenant entry rejected", async () => {
  const bad = event();
  bad.entries[0].tenantId = "seller-b";

  await assert.rejects(
    readSellerPayableDraft(input(makeTx({
      events: [bad],
    }))),
    /Ledger entry parent binding mismatch/
  );
});

test("unbalanced event rejected", async () => {
  const bad = event();
  bad.entries[1].amount = 899n;

  await assert.rejects(
    readSellerPayableDraft(input(makeTx({
      events: [bad],
    }))),
    /Unbalanced/
  );
});

test("missing transaction rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft(input({})),
    /Prisma transaction/
  );
});

test("missing request ID rejected", async () => {
  await assert.rejects(
    readSellerPayableDraft({
      ...input(makeTx()),
      requestId: "",
    }),
    /requestId required/
  );
});
