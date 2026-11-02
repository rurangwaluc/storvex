"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const policy = require(
  "../src/modules/marketplace/marketplaceBE11OperationalPolicy"
);

const actor = {
  provenance: "server-verified",
  role: "TENANT_OWNER",
  tenantId: "tenant_a",
  actorReference: "owner_a",
};

test("operator audit excludes sensitive input", () => {
  const entry = policy.createAuditEntry({
    trustedAuthorization: actor,
    tenantId: "tenant_a",
    subjectId: "job_a",
    code: "BE11_REVIEW_RECORDED",
    occurredAt: new Date("2026-11-02T10:00:00Z"),
    providerSecret: "SECRET",
    bankAccount: "PRIVATE",
  });

  assert.equal(entry.actorReference, "owner_a");
  assert.equal(entry.financialExecutionAuthorized, false);
  assert.doesNotMatch(JSON.stringify(entry), /SECRET|PRIVATE/);
});

test("cross-tenant audit and recovery denied", () => {
  assert.throws(() =>
    policy.createAuditEntry({
      trustedAuthorization: actor,
      tenantId: "tenant_b",
      subjectId: "job_a",
      code: "BE11_REVIEW_RECORDED",
      occurredAt: new Date(),
    })
  );

  assert.throws(() =>
    policy.authorizeRecoveryReview({
      trustedAuthorization: actor,
      tenantId: "tenant_b",
      jobId: "job_a",
      reference: "ref_a",
      action: "ACKNOWLEDGED",
      reasonCode: "MANUAL_REVIEW",
    })
  );
});

test("reconciliation mismatch produces critical alert", () => {
  const alert = policy.evaluateOperationalAlert({
    trustedAuthorization: actor,
    tenantId: "tenant_a",
    status: "MISMATCH",
    ageSeconds: 0,
    attempts: 0,
  });

  assert.equal(alert.code, "BE11_RECONCILIATION_MISMATCH");
  assert.equal(alert.severity, "critical");
  assert.equal(alert.financialExecutionAuthorized, false);
});

test("overdue reviews and exhausted retries produce alerts", () => {
  const overdue = policy.evaluateOperationalAlert({
    trustedAuthorization: actor,
    tenantId: "tenant_a",
    status: "REVIEW",
    ageSeconds: 3600,
    attempts: 0,
  });

  const exhausted = policy.evaluateOperationalAlert({
    trustedAuthorization: actor,
    tenantId: "tenant_a",
    status: "RETRY_DEFERRED",
    ageSeconds: 0,
    attempts: 3,
  });

  assert.equal(overdue.code, "BE11_REVIEW_OVERDUE");
  assert.equal(exhausted.code, "BE11_RETRY_EXHAUSTED");
});

test("recovery review never authorizes financial execution", () => {
  const decision = policy.authorizeRecoveryReview({
    trustedAuthorization: actor,
    tenantId: "tenant_a",
    jobId: "job_a",
    reference: "ref_a",
    action: "RETRY_REVIEW_REQUESTED",
    reasonCode: "MANUAL_REVIEW",
  });

  assert.equal(decision.automaticRetryAuthorized, false);
  assert.equal(decision.payoutAuthorized, false);
  assert.equal(decision.financialExecutionAuthorized, false);
});

test("invalid actions and forged actor are denied", () => {
  for (const action of ["PAYOUT", "EXECUTE_RETRY", "TRANSFER"]) {
    assert.throws(() =>
      policy.authorizeRecoveryReview({
        trustedAuthorization: actor,
        tenantId: "tenant_a",
        jobId: "job_a",
        reference: "ref_a",
        action,
        reasonCode: "MANUAL_REVIEW",
      })
    );
  }

  assert.throws(() =>
    policy.authorizeRecoveryReview({
      trustedAuthorization: {
        ...actor,
        provenance: "browser",
      },
      tenantId: "tenant_a",
      jobId: "job_a",
      reference: "ref_a",
      action: "ACKNOWLEDGED",
      reasonCode: "MANUAL_REVIEW",
    })
  );
});
