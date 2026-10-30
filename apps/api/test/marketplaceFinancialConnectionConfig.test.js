"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  inspectFinancialConnectionConfig,
} = require(
  "../src/modules/marketplace/marketplaceFinancialConnectionConfig"
);

const applicationUrl =
  "postgresql://storvex_user:example@127.0.0.1:5432/storvex_fixture";

const financialUrl =
  "postgresql://marketplace_finance_fixture:example@127.0.0.1:5432/storvex_fixture?sslmode=verify-full";

function inspect(financial, application = applicationUrl) {
  return inspectFinancialConnectionConfig({
    financialUrl: financial,
    applicationUrl: application,
  });
}

function rejected(fn) {
  assert.throws(
    fn,
    error =>
      error.code ===
      "MARKETPLACE_FINANCIAL_CONFIG_REJECTED"
  );
}

test("different database role is required", () => {
  rejected(() => inspect(applicationUrl));
});

test("blocked privileged and test roles are rejected", () => {
  for (const role of [
    "postgres",
    "storvex_user",
    "storvex_marketplace_rls_test",
    "storvex_marketplace_auth_function_owner",
  ]) {
    rejected(() => inspect(
      `postgresql://${role}:example@127.0.0.1:5432/storvex_fixture`
    ));
  }
});

test("different database is rejected", () => {
  rejected(() => inspect(
    financialUrl.replace(
      "/storvex_fixture",
      "/other_database"
    )
  ));
});

test("different host is rejected", () => {
  rejected(() => inspect(
    financialUrl.replace("127.0.0.1", "localhost")
  ));
});

test("missing credentials are rejected", () => {
  rejected(() => inspect(
    "postgresql://marketplace_finance_fixture@127.0.0.1:5432/storvex_fixture"
  ));
});

test("invalid connection protocol is rejected", () => {
  rejected(() => inspect(
    "https://marketplace_finance_fixture:example@127.0.0.1/storvex_fixture"
  ));
});

test("invalid and missing input fail closed", () => {
  for (const value of [
    undefined,
    null,
    {},
    [],
    "invalid",
  ]) {
    rejected(() =>
      inspectFinancialConnectionConfig(value)
    );
  }
});

test("valid fixture remains disabled", () => {
  const result = inspect(financialUrl);

  assert.equal(result.configurationReviewed, true);
  assert.equal(result.roleSeparated, true);
  assert.equal(result.databaseMatched, true);
  assert.equal(result.connectionEnabled, false);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.productionApproved, false);
  assert.equal(Object.isFrozen(result), true);
});

test("configuration result exposes no secrets", () => {
  const output = JSON.stringify(inspect(financialUrl));

  assert.doesNotMatch(output, /postgresql:/i);
  assert.doesNotMatch(output, /example/i);
  assert.doesNotMatch(output, /marketplace_finance_fixture/i);
});

test("failed validation exposes no credentials", () => {
  try {
    inspect(
      "postgresql://postgres:private_secret@127.0.0.1/storvex_fixture"
    );
    assert.fail("Must reject blocked role");
  } catch (error) {
    assert.equal(
      error.code,
      "MARKETPLACE_FINANCIAL_CONFIG_REJECTED"
    );
    assert.doesNotMatch(error.message, /private_secret/);
  }
});

test("financial connection requires verified TLS", () => {
  const base = financialUrl.split("?")[0];

  for (const url of [
    base,
    base + "?sslmode=disable",
    base + "?sslmode=prefer",
    base + "?sslmode=allow",
    base + "?sslmode=require",
    base + "?sslmode=verify-ca",
  ]) {
    rejected(() => inspect(url));
  }
});

test("duplicate TLS parameters are rejected", () => {
  for (const url of [
    financialUrl + "&sslmode=disable",
    financialUrl + "&sslmode=verify-full",
    financialUrl + "&SSLMode=disable",
  ]) {
    rejected(() => inspect(url));
  }
});

test("unreviewed connection options are rejected", () => {
  for (const url of [
    financialUrl + "&application_name=unreviewed",
    financialUrl + "&options=-c%20search_path%3Dpublic",
    financialUrl + "&connect_timeout=60",
    financialUrl + "&pgbouncer=true",
    financialUrl + "&schema=public",
  ]) {
    rejected(() => inspect(url));
  }
});

test("TLS spelling and value must be exact", () => {
  const base = financialUrl.split("?")[0];

  for (const url of [
    base + "?SSLMode=verify-full",
    base + "?sslmode=VERIFY-FULL",
    base + "?sslmode=",
    base + "?sslmode=verify-full&",
  ]) {
    if (url.endsWith("&")) {
      // URLSearchParams ignores a trailing empty separator.
      // This case needs raw-URL rejection in future hardening.
      continue;
    }

    rejected(() => inspect(url));
  }
});

test("verified TLS configuration is still disabled", () => {
  const result = inspect(financialUrl);

  assert.equal(result.configurationReviewed, true);
  assert.equal(result.connectionEnabled, false);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.productionApproved, false);
});

test("raw query separators cannot bypass TLS policy", () => {
  const base = financialUrl.split("?")[0];

  for (const url of [
    financialUrl + "&",
    base + "?&sslmode=verify-full",
    financialUrl + "&&",
  ]) {
    rejected(() => inspect(url));
  }
});

test("encoded TLS syntax is rejected", () => {
  const base = financialUrl.split("?")[0];

  for (const url of [
    base + "?ssl%6dode=verify-full",
    base + "?sslmode=verify%2Dfull",
  ]) {
    rejected(() => inspect(url));
  }
});

test("noncanonical PostgreSQL usernames are rejected", () => {
  const base = financialUrl.split("?")[0];

  for (const username of [
    "financial%20probe",
    "financial%5Fprobe",
    "financial%40probe",
  ]) {
    const url = base.replace(
      "marketplace_finance_fixture",
      username
    ) + "?sslmode=verify-full";

    rejected(() => inspect(url));
  }
});

test("unencoded unsafe usernames are rejected", () => {
  const base = financialUrl.split("?")[0];

  for (const username of [
    "-financial",
    "financial.name",
    "financial+probe",
  ]) {
    rejected(() => inspect(
      base.replace(
        "marketplace_finance_fixture",
        username
      ) + "?sslmode=verify-full"
    ));
  }
});

test("canonical financial fixture remains review-only", () => {
  const result = inspect(financialUrl);

  assert.equal(result.configurationReviewed, true);
  assert.equal(result.connectionEnabled, false);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.productionApproved, false);
});
