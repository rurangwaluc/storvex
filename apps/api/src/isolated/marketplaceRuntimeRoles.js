"use strict";

const ROLES = Object.freeze({
  PLATFORM_ISSUER: "platform-issuer",
  PROOF_AUTHORITY: "commission-proof-authority",
  FINANCIAL_EXECUTOR: "commission-financial-executor",
});

const ALLOWED_CREDENTIALS = Object.freeze({
  [ROLES.PLATFORM_ISSUER]: Object.freeze([
    "PLATFORM_JWT_PRIVATE_KEY",
    "PLATFORM_JWT_KEY_ID",
  ]),

  [ROLES.PROOF_AUTHORITY]: Object.freeze([
    "PLATFORM_JWT_PUBLIC_KEYS",
    "MARKETPLACE_APPROVAL_PROOF_KEY",
  ]),

  [ROLES.FINANCIAL_EXECUTOR]: Object.freeze([
    "MARKETPLACE_FINANCIAL_DATABASE_URL",
  ]),
});

function validateRuntimeCredentials(role, environment) {
  const allowed = ALLOWED_CREDENTIALS[role];

  if (!allowed || !environment ||
      typeof environment !== "object") {
    throw new Error("STORVEX_RUNTIME_ROLE_INVALID");
  }

  const sensitiveNames = new Set([
    ...Object.values(ALLOWED_CREDENTIALS).flat(),
    "PLATFORM_JWT_SECRET",
    "JWT_SECRET",
    "ACCESS_TOKEN_SECRET",
    "AUTH_SECRET",
    "BETTER_AUTH_SECRET",
    "DATABASE_URL",
    "DIRECT_URL",
    "SHADOW_DATABASE_URL",
    "REDIS_URL",
    "FLUTTERWAVE_SECRET_KEY",
    "FLUTTERWAVE_ENCRYPTION_KEY",
    "RESEND_API_KEY",
  ]);

  for (const name of sensitiveNames) {
    const value = environment[name];

    if (allowed.includes(name)) {
      if (typeof value !== "string" || !value.trim()) {
        throw new Error("STORVEX_RUNTIME_CREDENTIAL_REQUIRED");
      }
    } else if (value !== undefined) {
      throw new Error("STORVEX_RUNTIME_CREDENTIAL_ISOLATION_FAILED");
    }
  }

  return Object.freeze({
    role,
    credentialsValidated: true,
    financialOperationsEnabled: false,
  });
}

module.exports = Object.freeze({
  ROLES,
  validateRuntimeCredentials,
});
