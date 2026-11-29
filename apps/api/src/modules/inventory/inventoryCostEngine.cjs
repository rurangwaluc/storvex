"use strict";

// STORVEX_S04D_EXACT_COST_ENGINE_V1
const SCALE = 1000000n;
const MAX_BALANCE = 10n ** 30n - 1n;
const MAX_UNIT = 10n ** 24n - 1n;

function parse(value, max = MAX_BALANCE) {
  if (value === null || value === undefined) {
    throw new Error("COST_EVIDENCE_REQUIRED");
  }

  const text = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);

  if (!match) throw new Error("INVALID_COST_PRECISION");

  const amount =
    BigInt(match[1]) * SCALE +
    BigInt((match[2] || "").padEnd(6, "0"));

  if (amount > max) throw new Error("COST_OVERFLOW");
  return amount;
}

function format(value) {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;

  return sign +
    String(absolute / SCALE) + "." +
    String(absolute % SCALE).padStart(6, "0");
}

function quantity(value) {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 2147483647
  ) {
    throw new Error("INVALID_STOCK_QUANTITY");
  }
  return BigInt(value);
}

function divideRounded(n, d) {
  if (d <= 0n || n < 0n) {
    throw new Error("INVALID_COST_DIVISION");
  }
  return (n + d / 2n) / d;
}

function validateBalance(qty, balance) {
  if (qty === 0n && balance !== 0n) {
    throw new Error("INVALID_EMPTY_STOCK_BALANCE");
  }
}

function snapshot(before, after, unit) {
  if (
    after < 0n ||
    after > MAX_BALANCE ||
    unit < 0n ||
    unit > MAX_UNIT
  ) {
    throw new Error("COST_OVERFLOW");
  }

  return {
    unitCostSnapshot: format(unit),
    costValueBefore: format(before),
    costValueDelta: format(after - before),
    costValueAfter: format(after)
  };
}

function receive({beforeQty, balance, receivedQty, unitCost}) {
  const q = quantity(beforeQty);
  const received = quantity(receivedQty);

  if (received === 0n) {
    throw new Error("INVALID_RECEIPT_QUANTITY");
  }

  quantity(beforeQty + receivedQty);

  const before = parse(balance);
  const cost = parse(unitCost, MAX_UNIT);

  validateBalance(q, before);

  return snapshot(before, before + received * cost, cost);
}

function issue({beforeQty, balance, issuedQty}) {
  const q = quantity(beforeQty);
  const issued = quantity(issuedQty);
  const before = parse(balance);

  validateBalance(q, before);

  if (issued === 0n || issued > q) {
    throw new Error("INSUFFICIENT_COSTED_STOCK");
  }

  const allocated = issued === q
    ? before
    : divideRounded(before * issued, q);

  return snapshot(
    before,
    before - allocated,
    divideRounded(before, q)
  );
}

function opening({qty, unitCost}) {
  const q = quantity(qty);
  const unit = parse(unitCost, MAX_UNIT);
  const balance = q * unit;

  if (balance > MAX_BALANCE) {
    throw new Error("COST_OVERFLOW");
  }

  return format(balance);
}

function average({qty, balance}) {
  const q = quantity(qty);
  const amount = parse(balance);

  validateBalance(q, amount);

  if (q === 0n) return null;

  const result = divideRounded(amount, q);

  if (result > MAX_UNIT) {
    throw new Error("COST_OVERFLOW");
  }

  return format(result);
}


// STORVEX_S04D4B_COST_RECOVERY
function recover({beforeQty, balance, receivedQty, recoveredCost}) {
  const q = quantity(beforeQty);
  const received = quantity(receivedQty);

  if (received === 0n) {
    throw new Error("INVALID_RECOVERY_QUANTITY");
  }

  quantity(beforeQty + receivedQty);

  const before = parse(balance);
  const recovered = parse(recoveredCost);

  validateBalance(q, before);

  return snapshot(
    before,
    before + recovered,
    divideRounded(recovered, received)
  );
}

function allocateRecovery({
  originalQty,
  originalCost,
  previouslyReturnedQty,
  returnQty
}) {
  const total = quantity(originalQty);
  const previous = quantity(previouslyReturnedQty);
  const returned = quantity(returnQty);
  const value = parse(originalCost);

  if (
    total === 0n ||
    returned === 0n ||
    previous + returned > total
  ) {
    throw new Error("INVALID_COST_RECOVERY_QUANTITY");
  }

  const prior = divideRounded(value * previous, total);
  const cumulative = divideRounded(
    value * (previous + returned), total
  );

  return format(cumulative - prior);
}

module.exports = {
  receive, issue, opening, average,
  recover, allocateRecovery
};

