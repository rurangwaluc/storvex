"use strict";

/*
 * Marketplace financial connection configuration.
 *
 * Pure validation only.
 * No environment reads, Prisma construction, SQL or network access.
 * A valid configuration does NOT enable financial operations.
 */

const BLOCKED_ROLES = new Set([
  "postgres",
  "storvex_user",
  "storvex_marketplace_rls_test",
  "storvex_marketplace_auth_function_owner",
]);

function deny() {
  const error = new Error(
    "Marketplace financial connection configuration rejected"
  );
  error.code = "MARKETPLACE_FINANCIAL_CONFIG_REJECTED";
  throw error;
}

function inspectFinancialConnectionConfig(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    deny();
  }

  const { financialUrl, applicationUrl } = input;

  if (
    typeof financialUrl !== "string" ||
    typeof applicationUrl !== "string" ||
    !financialUrl ||
    !applicationUrl
  ) {
    deny();
  }

  let financial;
  let application;

  try {
    financial = new URL(financialUrl);
    application = new URL(applicationUrl);
  } catch {
    deny();
  }

  const validProtocol = url =>
    url.protocol === "postgresql:" ||
    url.protocol === "postgres:";

  if (
    !validProtocol(financial) ||
    !validProtocol(application)
  ) {
    deny();
  }

  if (
    !financial.hostname ||
    !financial.username ||
    !financial.password ||
    !application.hostname ||
    !application.username ||
    !application.pathname ||
    !financial.pathname
  ) {
    deny();
  }

  // Validate the raw query before URL parsing can normalize
  // empty separators, escapes or alternate spellings.
  const requiredQuery = "?sslmode=verify-full";

  if (
    !financialUrl.endsWith(requiredQuery) ||
    financialUrl.indexOf("?") !==
      financialUrl.length - requiredQuery.length
  ) {
    deny();
  }

  // Reject encoded or noncanonical PostgreSQL usernames.
  // Database-role naming policy is deliberately narrow.
  if (
    financial.username.includes("%") ||
    !/^[A-Za-z][A-Za-z0-9_]*$/.test(
      financial.username
    )
  ) {
    deny();
  }

  const financialRole = decodeURIComponent(
    financial.username
  );

  const applicationRole = decodeURIComponent(
    application.username
  );

  if (
    BLOCKED_ROLES.has(financialRole.toLowerCase()) ||
    financialRole === applicationRole
  ) {
    deny();
  }

  // A separate financial ROLE may still access the same
  // database as the application through a separate pool.
  // Reject cross-database configuration in this proposal.
  if (
    financial.hostname.toLowerCase() !==
      application.hostname.toLowerCase() ||
    (financial.port || "5432") !==
      (application.port || "5432") ||
    financial.pathname !== application.pathname
  ) {
    deny();
  }

  // Only a single explicitly reviewed TLS option is accepted.
  // Unknown or duplicate options must not reach the DB driver.
  const parameters = [...financial.searchParams.entries()];

  if (
    financial.hash ||
    application.hash ||
    parameters.length !== 1 ||
    parameters[0][0] !== "sslmode" ||
    parameters[0][1] !== "verify-full"
  ) {
    deny();
  }

  // No connection URL, role name or secret is returned.
  // This result is NOT permission to connect.
  return Object.freeze({
    configurationReviewed: true,
    connectionEnabled: false,
    financialOperationsEnabled: false,
    roleSeparated: true,
    databaseMatched: true,
    productionApproved: false,
  });
}

module.exports = Object.freeze({
  inspectFinancialConnectionConfig,
});
