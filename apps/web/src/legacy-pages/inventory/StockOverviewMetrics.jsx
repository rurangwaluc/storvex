// STORVEX_STOCK_APPROVED_SECTION_02_20261123
// Only real branch summary values. Never infer correction-request counts from movement history.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import InventoryValueDrawer from "./InventoryValueDrawer";
import { Boxes, AlertTriangle, PackageX, ClipboardCheck, Wallet, TrendingUp, ChartNoAxesCombined, LockKeyhole } from "lucide-react";
import { getActiveBranchId } from "../../services/apiClient";
import inventoryApi from "../../services/inventoryApi";
import "./StockOverviewMetrics.css";

const number = new Intl.NumberFormat("en");
function Metric({ icon: Icon, label, value, hint, tone, loading, unavailable }) {
  return (
    <article className={`svx-stock-v2-card is-${tone}`}>
      <span className="svx-stock-v2-icon" aria-hidden="true"><Icon size={23} strokeWidth={1.9} /></span>
      <div className="svx-stock-v2-card-body">
        <span className="svx-stock-v2-label">{label}</span>
        {loading ? <span className="svx-stock-v2-skeleton" aria-label="Loading stock metric" /> :
          <strong className="svx-stock-v2-number" aria-label={unavailable ? `${label} unavailable` : undefined}>{value}</strong>}
        {hint ? <span className="svx-stock-v2-hint">{hint}</span> : null}
      </div>
    </article>
  );
}
export default function StockOverviewMetrics() {
  // STORVEX_S03_COMPACT_VALUATION
  const [valuationOpen, setValuationOpen] = useState(false);
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(() => getActiveBranchId() || "default");
  useEffect(() => {
    const refresh = () => {
      setBranchId(getActiveBranchId() || "default");
      setValuationOpen(false);
      queryClient.invalidateQueries({queryKey: ["inventory-summary"]});
      queryClient.invalidateQueries({queryKey: ["inventory-valuation"]});
    };
    window.addEventListener("storvex:branch-changed", refresh);
    window.addEventListener("storvex:workspace-refreshed", refresh);
    return () => {
      window.removeEventListener("storvex:branch-changed", refresh);
      window.removeEventListener("storvex:workspace-refreshed", refresh);
    };
  }, []);
  const query = useQuery({
    queryKey: ["inventory-summary", branchId],
    queryFn: () => inventoryApi.getInventorySummary({}, {
      branchId: branchId === "default" ? undefined : branchId,
    }),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  const summary = query.data?.summary;
  // STORVEX_S02_INVENTORY_VALUATION_V1
  const canViewCosts = query.data?.canViewCosts === true;
  const money = (value) =>
    value != null && Number.isFinite(Number(value))
      ? new Intl.NumberFormat("en-RW", {
          style: "currency",
          currency: "RWF",
          currencyDisplay: "code",
          maximumFractionDigits: 0,
        }).format(Number(value))
      : "—";

  const costValue = summary?.stockCostValue;
  const salesValue = summary?.stockSellValue;

  const potentialProfit =
    costValue != null &&
    salesValue != null &&
    Number.isFinite(Number(costValue)) &&
    Number.isFinite(Number(salesValue))
      ? Number(salesValue) - Number(costValue)
      : null;

  const ready = !query.isPending && !query.isError && !!summary;
  const metric = (field) => ready && summary[field] != null && Number.isFinite(Number(summary[field]))
    ? number.format(Number(summary[field])) : "—";
  const description = query.isError ? "Unable to load — retry from Products" : "Current branch";
  return (
    <>
    <section className="svx-stock-v2-overview" aria-label="Current branch stock summary">
      <Metric icon={Boxes} label="Units in stock" value={metric("totalStockUnits")}
        hint={null} tone="green" loading={query.isPending} unavailable={!ready} />
      <Metric icon={AlertTriangle} label="Low stock products" value={metric("lowStockCount")}
        hint={null} tone="orange" loading={query.isPending} unavailable={!ready} />
      <Metric icon={PackageX} label="Out of stock" value={metric("outOfStockCount")}
        hint={null} tone="red" loading={query.isPending} unavailable={!ready} />
      {canViewCosts && !query.isError ? (
        <button type="button"
          className="svx-valuation-trigger"
          aria-label="View inventory value breakdown"
          onClick={() => setValuationOpen(true)}>
          <Metric icon={Wallet}
            label="Inventory value"
            value={money(costValue)}
            tone="purple"
            loading={query.isFetching}
            unavailable={costValue == null}
            hint={costValue == null
              ? "Cost not available"
              : summary?.costAvailability?.source ===
                "HISTORICAL_INVENTORY_BALANCE"
                ? "View breakdown →"
                : "Estimated / View breakdown →"} />
        </button>
      ) : (
        <Metric icon={ClipboardCheck}
          label="Pending corrections" value="—"
          hint={null} tone="purple" unavailable />
      )}
    </section>

    {valuationOpen && canViewCosts && !query.isError ? (
      <InventoryValueDrawer
        key={branchId}
        branchId={branchId}
        onClose={() => setValuationOpen(false)}
      />
    ) : null}
    </>
  );
}
