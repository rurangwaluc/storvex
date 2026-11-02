"use strict";

const {
  classifyAlert,
  guardOperations,
} = require("./marketplaceBE11Operations");

const {
  DISABLED_FINANCE,
} = require("./marketplaceBE11ReportingPipeline");

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const CODE = /^BE11_[A-Z_]{3,48}$/;

const ACTIONS = new Set([
  "ACKNOWLEDGED",
  "RETRY_REVIEW_REQUESTED",
  "MANUAL_ESCALATION",
  "RECONCILIATION_REVIEWED",
]);

function deny() {
  const error = new Error("BE11_OPERATION_DENIED");
  error.code = "BE11_OPERATION_DENIED";
  throw error;
}

function valid(value) {
  return typeof value === "string" && ID.test(value);
}

function authorized(actor, tenantId) {
  if (
    !actor ||
    actor.provenance !== "server-verified" ||
    actor.role !== "TENANT_OWNER" ||
    actor.tenantId !== tenantId ||
    !valid(actor.actorReference) ||
    !valid(tenantId)
  ) deny();
}

function createAuditEntry({
  trustedAuthorization,
  tenantId,
  subjectId,
  code,
  occurredAt,
}) {
  guardOperations(DISABLED_FINANCE);
  authorized(trustedAuthorization, tenantId);

  if (
    !valid(subjectId) ||
    !CODE.test(code) ||
    !(occurredAt instanceof Date) ||
    !Number.isFinite(occurredAt.getTime())
  ) deny();

  return Object.freeze({
    area: "marketplace_operations",
    code,
    subjectId,
    occurredAt: occurredAt.toISOString(),
    actorReference: trustedAuthorization.actorReference,
    financialExecutionAuthorized: false,
  });
}

function evaluateOperationalAlert({
  trustedAuthorization,
  tenantId,
  status,
  ageSeconds,
  attempts,
}) {
  guardOperations(DISABLED_FINANCE);
  authorized(trustedAuthorization, tenantId);

  const result = classifyAlert({
    tenantId,
    status,
    ageSeconds,
    attempts,
  });

  if (!result) return null;

  return Object.freeze({
    code: result.code,
    severity: result.severity,
    financialExecutionAuthorized: false,
  });
}

function authorizeRecoveryReview({
  trustedAuthorization,
  tenantId,
  jobId,
  reference,
  action,
  reasonCode,
}) {
  guardOperations(DISABLED_FINANCE);
  authorized(trustedAuthorization, tenantId);

  if (
    !valid(jobId) ||
    !valid(reference) ||
    !ACTIONS.has(action) ||
    typeof reasonCode !== "string" ||
    !/^[A-Z_]{3,64}$/.test(reasonCode)
  ) deny();

  return Object.freeze({
    tenantId,
    jobId,
    reference,
    action,
    reasonCode,
    actorReference: trustedAuthorization.actorReference,
    financialExecutionAuthorized: false,
    automaticRetryAuthorized: false,
    payoutAuthorized: false,
  });
}

module.exports = {
  createAuditEntry,
  evaluateOperationalAlert,
  authorizeRecoveryReview,
};
