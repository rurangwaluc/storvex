"use strict";

// STORVEX_S04D5D_HISTORICAL_ACCOUNTING

function decimalMicros(value) {
  if (value == null) {
    throw new Error("FINANCIAL_VALUE_REQUIRED");
  }

  const text = typeof value.toFixed === "function"
    ? value.toFixed(6)
    : String(value);

  const match = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(text);

  if (!match) {
    throw new Error("INVALID_FINANCIAL_DECIMAL");
  }

  const amount =
    BigInt(match[2]) * 1000000n +
    BigInt((match[3] || "").padEnd(6, "0"));

  return match[1] === "-" ? -amount : amount;
}

function formatMicros(amount) {
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;

  return (negative ? "-" : "") +
    String(absolute / 1000000n) + "." +
    String(absolute % 1000000n).padStart(6, "0");
}

function calculatePeriod(row) {
  const missingSaleCosts = Number(row.missingSaleCosts || 0);
  const missingRefundCosts = Number(row.missingRefundCosts || 0);

  const complete =
    missingSaleCosts === 0 &&
    missingRefundCosts === 0;

  const grossSales = decimalMicros(row.grossSales);
  const refunds = decimalMicros(row.refunds);
  const netSales = grossSales - refunds;

  const grossCost = complete
    ? decimalMicros(row.grossCost)
    : null;

  const recoveredCost = complete
    ? decimalMicros(row.recoveredCost)
    : null;

  const netCost = complete
    ? grossCost - recoveredCost
    : null;

  const grossProfit = complete
    ? netSales - netCost
    : null;

  return {
    grossSales: formatMicros(grossSales),
    refunds: formatMicros(refunds),
    netSales: formatMicros(netSales),

    grossCost: complete
      ? formatMicros(grossCost)
      : null,

    recoveredCost: complete
      ? formatMicros(recoveredCost)
      : null,

    netCost: complete
      ? formatMicros(netCost)
      : null,

    grossProfit: complete
      ? formatMicros(grossProfit)
      : null,

    salesCount: Number(row.salesCount || 0),
    itemLinesCount: Number(row.itemLinesCount || 0),
    unitsSold: Number(row.unitsSold || 0),

    dataQuality: {
      source: "HISTORICAL_TRANSACTION_SNAPSHOTS",
      complete,
      missingSaleCosts,
      missingRefundCosts,
    },
  };
}

async function loadHistoricalPeriod(database, scope) {
  const {
    tenantId,
    branchId = null,
    start,
    end,
  } = scope;

  if (!tenantId ||
      !(start instanceof Date) ||
      !(end instanceof Date) ||
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start > end) {
    throw new Error("INVALID_FINANCIAL_SCOPE");
  }

  const rows = await database.$queryRaw`
    WITH period_sales AS (
      SELECT s.id, s.total
      FROM "Sale" s
      WHERE s."tenantId" = ${tenantId}
        AND (
          CAST(${branchId} AS text) IS NULL
          OR s."branchId" = ${branchId}
        )
        AND s."createdAt" >= ${start}
        AND s."createdAt" <= ${end}
        AND s."isDraft" = false
        AND s."isCancelled" = false
    ),
    sale_costs AS (
      SELECT
        COALESCE(
          SUM(si."costValueSnapshot"), 0
        ) AS cost,
        COUNT(si.id) AS lines,
        COALESCE(SUM(si.quantity), 0) AS units,
        COUNT(*) FILTER (
          WHERE si.id IS NULL
             OR si."costValueSnapshot" IS NULL
             OR si."unitCostSnapshot" IS NULL
             OR si."costEvidenceSource" IS NULL
             OR btrim(si."costEvidenceSource") = ''
        ) AS missing
      FROM period_sales s
      LEFT JOIN "SaleItem" si
        ON si."saleId" = s.id
    ),
    period_refunds AS (
      SELECT r.id, r.total
      FROM "SaleRefund" r
      JOIN "Sale" s ON s.id = r."sale_id"
      WHERE r."tenant_id" = ${tenantId}
        AND s."tenantId" = ${tenantId}
        AND (
          CAST(${branchId} AS text) IS NULL
          OR r."branch_id" = ${branchId}
        )
        AND r."created_at" >= ${start}
        AND r."created_at" <= ${end}
        AND s."isDraft" = false
        AND s."isCancelled" = false
    ),
    refund_costs AS (
      SELECT
        COALESCE(
          SUM(ri."recoveredCostValue"), 0
        ) AS cost,
        COUNT(*) FILTER (
          WHERE ri.id IS NULL
             OR ri."recoveredCostValue" IS NULL
             OR ri."returnCondition" IS NULL
             OR ri."costEvidenceSource" IS NULL
             OR btrim(ri."costEvidenceSource") = ''
        ) AS missing
      FROM period_refunds r
      LEFT JOIN "SaleRefundItem" ri
        ON ri."refund_id" = r.id
    )
    SELECT
      (
        SELECT COALESCE(
          SUM(total::numeric), 0
        )::numeric(38,6)::text
        FROM period_sales
      ) AS "grossSales",
      (
        SELECT COALESCE(
          SUM(total::numeric), 0
        )::numeric(38,6)::text
        FROM period_refunds
      ) AS "refunds",
      sc.cost::numeric(38,6)::text AS "grossCost",
      rc.cost::numeric(38,6)::text AS "recoveredCost",
      sc.missing AS "missingSaleCosts",
      rc.missing AS "missingRefundCosts",
      sc.lines AS "itemLinesCount",
      sc.units AS "unitsSold",
      (SELECT COUNT(*) FROM period_sales) AS "salesCount"
    FROM sale_costs sc
    CROSS JOIN refund_costs rc
  `;

  if (!rows || rows.length !== 1) {
    throw new Error("HISTORICAL_ACCOUNTING_UNAVAILABLE");
  }

  return calculatePeriod(rows[0]);
}

module.exports = {
  decimalMicros,
  formatMicros,
  calculatePeriod,
  loadHistoricalPeriod,
};
