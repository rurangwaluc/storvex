"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPhase04VerifiedEvidenceWriter
} = require("./marketplacePhase04VerifiedEvidenceWriter");

const request = {
  tenantId: "tenant1",
  intentId: "intent1",
  attemptId: "attempt1",
  commissionPolicyId: "policy1",
  commissionRateBps: 300,
  providerTransactionId: "123456789",
  reference: "storvex_checkout_123",
  amount: "115000",
  currency: "RWF",
  providerFeeAmount: "2500",
  providerSettlementAmount: "112500",
  providerPayloadSha256: "a".repeat(64),
  providerVerifiedAt: new Date().toISOString(),
  evidenceSource: "FLUTTERWAVE_V3_AUTHENTICATED_GET",
  financialReleaseAuthorized: false,
  payoutAuthorized: false
};

test("disabled by default", () => {
  assert.throws(
    () => createPhase04VerifiedEvidenceWriter(),
    /SVX_P04_EVIDENCE_WRITER_DISABLED/
  );
});

test("missing provider digest denies before SQL", async () => {
  const writer = createPhase04VerifiedEvidenceWriter({
    enabled: true
  });

  let calls = 0;

  await assert.rejects(
    writer({
      client: {
        async query() {
          calls++;
        }
      },
      request: {
        ...request,
        providerPayloadSha256: undefined
      }
    }),
    /SVX_P04_TRUSTED_PROVIDER_EVIDENCE_REQUIRED/
  );

  assert.equal(calls, 0);
});

test("5 percent denied before SQL", async () => {
  const writer = createPhase04VerifiedEvidenceWriter({
    enabled: true
  });

  await assert.rejects(
    writer({
      client: {
        async query() {
          throw Error("SQL_SHOULD_NOT_RUN");
        }
      },
      request: {
        ...request,
        commissionRateBps: 500
      }
    }),
    /SVX_P04_TRUSTED_PROVIDER_EVIDENCE_REQUIRED/
  );
});

test("unconfirmed database insert denies custody", async () => {
  const writer = createPhase04VerifiedEvidenceWriter({
    enabled: true
  });

  let calls = 0;

  await assert.rejects(
    writer({
      client: {
        async query() {
          calls++;
          return calls === 1
            ? { rows: [{ id: "attempt1" }] }
            : { rows: [] };
        }
      },
      request
    }),
    /SVX_P04_VERIFIED_RECORD_NOT_CONFIRMED/
  );

  assert.equal(calls, 3);
});

test("database custody failure is propagated", async () => {
  const writer = createPhase04VerifiedEvidenceWriter({
    enabled: true
  });

  let calls = 0;

  await assert.rejects(
    writer({
      client: {
        async query() {
          calls++;

          if (calls === 1) {
            return { rows: [{ id: "attempt1" }] };
          }
          if (calls === 2 || calls === 3) {
            return { rows: [{ id: "verified1" }] };
          }

          throw Error("DATABASE_CUSTODY_DENIED");
        }
      },
      request
    }),
    /DATABASE_CUSTODY_DENIED/
  );

  assert.equal(calls, 4);
});


test("attempt transitions before verified evidence INSERT", async () => {
  const writer = createPhase04VerifiedEvidenceWriter({ enabled:true });
  const queries = [];
  await writer({request,client:{async query(sql,params){
    queries.push({sql,params});
    if (queries.length === 1) return {rows:[{id:"attempt1"}]};
    if (queries.length === 2) return {rows:[{id:"verified1"}]};
    if (queries.length === 3) return {rows:[{id:"verified1"}]};
    return {rows:[{result:{disposition:"NEW"}}]};
  }}});
  assert.equal(queries.length,4);
  assert.match(queries[0].sql,/UPDATE public\."MarketplacePaymentAttempt"/);
  assert.match(queries[0].sql,/"status" = 'PENDING'/);
  assert.match(queries[1].sql,/INSERT INTO public\."MarketplaceVerifiedTransaction"/);
  assert.match(queries[3].sql,/marketplaceWeb05CaptureEvidence/);
});

test("cannot insert verified record when attempt transition and prior verification both fail", async()=>{
  const writer = createPhase04VerifiedEvidenceWriter({enabled:true});
  let calls=0;
  await assert.rejects(writer({request,client:{async query(){calls++;return {rows:[]};}}}),
    /SVX_P04_VERIFIED_ATTEMPT_NOT_CONFIRMED/);
  assert.equal(calls,2);
});

test("matching already verified attempt supports idempotent retry",async()=>{
  const writer=createPhase04VerifiedEvidenceWriter({enabled:true});
  const queries=[];
  await writer({request,client:{async query(sql){
    queries.push(sql);
    if(queries.length===1)return {rows:[]};
    if(queries.length===2)return {rows:[{id:"attempt1"}]};
    if(queries.length===3)return {rows:[]};
    if(queries.length===4)return {rows:[{id:"verified1"}]};
    return {rows:[{result:{disposition:"DUPLICATE"}}]};
  }}});
  assert.equal(queries.length,5);
  assert.match(queries[1],/"providerTransactionId" = \$4::text/);
  assert.match(queries[1],/FOR SHARE/);
});
