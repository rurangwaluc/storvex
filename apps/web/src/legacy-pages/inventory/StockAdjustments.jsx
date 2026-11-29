import { useRef as useStockDropdownRef } from "react";
import { stockAdjustmentReasons } from "../../lib/stockAdjustmentReasons";
import { ChevronDown as StockDropdownChevronDown } from "lucide-react";
// STORVEX_STOCK_ACTIVITY_TOOLBAR_NO_GLOW_20261123 — single compact activity toolbar; real export unchanged.
// STORVEX_STOCK_SECTION_04C_BUSINESS_CLEANUP_20261123 — business-first recent activity controls; no duplicate refresh/count/period text.
// STORVEX_STOCK_SECTION_04B_ACTIVITY_ACTIONS_20261123 — stock activity controls live inside their own card.
// STORVEX_STOCK_APPROVED_SECTION_04A_20261123 — approved recent-activity section, real movement records only.
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getActiveBranchId } from "../../services/apiClient";
import { getProductById } from "../../services/inventoryApi";
import { getInventoryProductImages, getProductImageUrl } from "../../utils/productImages";
import toast from "react-hot-toast";
import {
  ArrowLeft,
  Boxes,
  CheckCircle2,
  Download,
  FileText,
  MinusCircle,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingUp,
} from "lucide-react";

import AsyncButton from "../../components/ui/AsyncButton";
import useTenantDateTime from "../../hooks/useTenantDateTime";
import {
  downloadStockAdjustmentsExcel,
  getStockAdjustments,
} from "../../services/inventoryApi";
import { handleSubscriptionBlockedError } from "../../utils/subscriptionError";
import "./StockAdjustments.css";

// STORVEX_STOCK_MOVEMENTS_STEP1_20261123: visible counts are not total database counts; correction approval remains separate.
// STORVEX_STOCK_MOVEMENTS_STEP2_20261123: 30-day default, honest empty states and loaded-record summaries.
// STORVEX_STOCK_RESPONSIVE_LISTING_LIMITS_V1_20261123
const MOBILE_PAGE_SIZE = 5;
const DESKTOP_PAGE_SIZE = 10;
const MOBILE_STOCK_QUERY = "(max-width: 640px)";

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

function cleanString(value) {
  const s = String(value || "").trim();
  return s || "";
}

function shiftDateInput(value, days) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";

  const date = new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]) + Number(days || 0),
    ),
  );

  return date.toISOString().slice(0, 10);
}

function formatNumber(value) {
  const n = Number(value || 0);

  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(Number.isFinite(n) ? n : 0);
}

function stockTypeLabel(type) {
  const value = cleanString(type).toUpperCase();

  if (value === "RESTOCK") return "Stock added";
  if (value === "LOSS") return "Stock removed";
  if (value === "CORRECTION") return "Count corrected";

  return "Stock changed";
}

function stockTypeShortLabel(type) {
  const value = cleanString(type).toUpperCase();

  if (value === "RESTOCK") return "Added";
  if (value === "LOSS") return "Removed";
  if (value === "CORRECTION") return "Corrected";

  return "Changed";
}

function stockChangeValue(row) {
  const delta = Number(row?.delta ?? 0);

  if (delta > 0) return `+${formatNumber(delta)}`;
  return formatNumber(delta);
}

function stockChangeTone(row) {
  const type = cleanString(row?.type).toUpperCase();
  const delta = Number(row?.delta ?? 0);

  if (type === "RESTOCK" || delta > 0) return "success";
  if (type === "LOSS" || delta < 0) return "danger";
  if (type === "CORRECTION") return "warning";

  return "neutral";
}

function productName(row) {
  return cleanString(row?.product?.name) || "Unknown product";
}

function productCategory(row) {
  return [cleanString(row?.product?.brand), cleanString(row?.product?.category)]
    .filter(Boolean)
    .join(" / ") || "No category";
}

function changedBy(row) {
  return cleanString(row?.createdBy?.name || row?.createdBy?.email) || "Not recorded";
}

function rowNote(row) {
  return cleanString(row?.note) || "No note was added.";
}

function branchLabelFromStorage() {
  const name = cleanString(localStorage.getItem("activeBranchName"));
  const code = cleanString(localStorage.getItem("activeBranchCode"));

  if (code && name) return `${code} • ${name}`;
  if (name) return name;
  if (code) return code;

  return "Current branch";
}

// STORVEX_STOCK_MOVEMENT_DROPDOWN_V2_20261123
// A branded, accessible movement filter; existing type state and API request are unchanged.
const MOVEMENT_CHOICES = [
  { value: "", label: "All movements" },
  { value: "RESTOCK", label: "Stock added" },
  { value: "LOSS", label: "Stock removed" },
  { value: "CORRECTION", label: "Count corrected" },
];

function MovementTypeDropdown({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const rootRef = useStockDropdownRef(null);
  const selectedIndex = Math.max(0, MOVEMENT_CHOICES.findIndex((item) => item.value === value));
  const selected = MOVEMENT_CHOICES[selectedIndex];

  useEffect(() => {
    if (!open) return undefined;
    function dismiss(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function focusOption(index) {
    requestAnimationFrame(() => {
      const options = rootRef.current?.querySelectorAll('[role="option"]');
      options?.[Math.max(0, Math.min(index, options.length - 1))]?.focus();
    });
  }

  function choose(item) {
    onChange(item.value);
    setOpen(false);
    requestAnimationFrame(() => rootRef.current?.querySelector('.svx-stock-movement-trigger')?.focus());
  }

  function onTriggerKeyDown(event) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      focusOption(selectedIndex);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  function onMenuKeyDown(event) {
    const options = [...(rootRef.current?.querySelectorAll('[role="option"]') || [])];
    const current = options.indexOf(document.activeElement);
    let next = null;
    if (event.key === "ArrowDown") next = Math.min(options.length - 1, current + 1);
    if (event.key === "ArrowUp") next = Math.max(0, current - 1);
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = options.length - 1;
    if (next !== null) {
      event.preventDefault();
      options[next]?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      rootRef.current?.querySelector('.svx-stock-movement-trigger')?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className={cx("svx-stock-movement-select", open && "is-open")}>
      <button
        type="button"
        className="svx-stock-movement-trigger"
        aria-label={`Movement type: ${selected.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={onTriggerKeyDown}
      >
        <span>{selected.label}</span>
        <StockDropdownChevronDown size={16} aria-hidden="true" />
      </button>
      {open ? (
        <div className="svx-stock-movement-menu" role="listbox" aria-label="Filter movements" onKeyDown={onMenuKeyDown}>
          {MOVEMENT_CHOICES.map((item) => (
            <button
              type="button"
              key={item.value || "all"}
              role="option"
              aria-selected={item.value === value}
              className={cx("svx-stock-movement-option", item.value === value && "is-selected")}
              onClick={() => choose(item)}
            >
              <span>{item.label}</span>
              {item.value === value ? <CheckCircle2 size={15} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function StatusText({ tone = "neutral", children }) {
  return <span className={cx("svx-stock-activity-status-text", `is-${tone}`)}>{children}</span>;
}

function StatCard({ icon: Icon, label, value, note, tone = "neutral" }) {
  return (
    <article className={cx("svx-stock-activity-stat", `is-${tone}`)}>
      <span aria-hidden="true">
        <Icon size={18} strokeWidth={2.35} />
      </span>

      <div>
        <p>{label}</p>
        <strong>{value}</strong>
        {note ? <small>{note}</small> : null}
      </div>
    </article>
  );
}

function EmptyState({ filtered, onReset }) {
  return (
    <section className="svx-stock-activity-empty">
      <span aria-hidden="true">
        <FileText size={28} strokeWidth={2.25} />
      </span>

      <h3>{filtered ? "No matching stock movements" : "No stock movements recorded"}</h3>
      <p>{filtered
        ? "No records match the selected search, movement type, or dates. Try a wider period."
        : "No stock movement records were returned for this branch. Receipts, losses, and approved count corrections will appear here when recorded."}</p>
      {filtered ? <button type="button" className="svx-stock-activity-reset" onClick={onReset}>Show all dates and types</button> : null}
    </section>
  );
}

// STORVEX_STOCK_SECTION_05_ACTUAL_ACTIVITY_20261123 — read-only facts from existing API.
// No guessed product image or transaction reference: neither field is verified in this response.
function ActivityTable({ rows, onOpen }) {
  const { formatDateTime } = useTenantDateTime();
  return (
    <div className="svx-stock-v5-table-scroll" role="region" aria-label="Recent inventory changes" tabIndex={0}>
      <table className="svx-stock-v5-table">
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col">Movement</th>
            <th scope="col" className="is-number">Change</th>
            <th scope="col" className="is-number">Before</th>
            <th scope="col" className="is-number">After</th>
            <th scope="col">Date &amp; time</th>
            <th scope="col">By</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const tone = stockChangeTone(row);
            const note = cleanString(row?.note);
            return (
              <tr key={row.id} className="svx-movement-clickable" onClick={() => onOpen(row)}>
                <td className="svx-stock-v5-product">
                  <div className="svx-stock-real-desktop-product"><StockMovementProductPhoto row={row} /><span><strong>{productName(row)}</strong>
                  <small>{productCategory(row)}</small>
                  {note ? <small title={note} className="svx-stock-v5-note">{note}</small> : null}</span></div>
                </td>
                <td><span className={cx('svx-stock-v5-type', `is-${tone}`)}>{stockTypeLabel(row?.type)}</span></td>
                <td className={cx('is-number','svx-stock-v5-change',`is-${tone}`)}>{stockChangeValue(row)}</td>
                <td className="is-number">{formatNumber(row?.beforeQty)}</td>
                <td className="is-number">{formatNumber(row?.afterQty)}</td>
                <td className="svx-stock-v5-date">{row?.createdAt ? formatDateTime(row.createdAt) : '—'}</td>
                <td className="svx-stock-v5-actor"><div className="svx-movement-actor">{changedBy(row)}<button type="button" aria-label={`View movement for ${productName(row)}`} onClick={event => { event.stopPropagation(); onOpen(row); }}>›</button></div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// STORVEX_STOCK_MOBILE_REFERENCE_ACCEPTANCE_20261123
// Compact real stock-movement rows; details expand only when requested.
// No invented photos, SKUs, stock references, or transaction metadata.
// STORVEX_STOCK_REAL_PRODUCT_IMAGES_KPI_CLEAN_V1_20261123
// Display only genuine internal inventory images; never guess from product names.
// A scoped product-detail read is attempted only if the movement has a product ID.
function StockMovementProductPhoto({ row }) {
  const id = cleanString(row?.productId || row?.product?.id);
  const branchId = getActiveBranchId() || "default";
  const inlineImage = getProductImageUrl(getInventoryProductImages(row?.product)[0]);
  const detail = useQuery({
    queryKey: ["stock-activity-product-photo", branchId, id],
    queryFn: () => getProductById(id, { branchId: branchId === "default" ? undefined : branchId }),
    enabled: Boolean(id && !inlineImage),
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const product = detail.data?.product || detail.data?.data?.product || detail.data?.data || detail.data;
  const url = inlineImage || getProductImageUrl(getInventoryProductImages(product)[0]);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [url]);
  if (!url || broken) return (
    <span className="svx-stock-real-photo is-fallback" aria-label="No product image available"><Boxes size={19} strokeWidth={1.8}/></span>
  );
  return <span className="svx-stock-real-photo"><img src={url} alt="" loading="lazy" onError={() => setBroken(true)}/></span>;
}

function ChangeCard({ row, onOpen }) {
  const tone = stockChangeTone(row);
  return (
    <div className={cx("svx-stock-v6-row", `is-${tone}`)}>
      <button type="button" className="svx-stock-v6-summary svx-movement-mobile-button" onClick={() => onOpen(row)} aria-label={`View movement for ${productName(row)}`}>
        <StockMovementProductPhoto row={row} />
        <span className="svx-stock-v6-product"><strong>{productName(row)}</strong><small>{productCategory(row)}</small></span>
        <span className="svx-stock-v6-movement"><span className={cx("svx-stock-v6-label", `is-${tone}`)}>{stockTypeShortLabel(row?.type)}</span><strong className={cx(`is-${tone}`)}>{stockChangeValue(row)} units</strong></span>
        <span className="svx-stock-v6-balance"><small>Stock after</small><strong>{formatNumber(row?.afterQty)}</strong></span>
        <span className="svx-stock-v6-chevron" aria-hidden="true">›</span>
      </button>
    </div>
  );
}

// STORVEX_MOVEMENT_DETAILS_V1 — read-only, actual movement data only.
// STORVEX_S04E_FINANCIAL_IMPACT

function movementCost(value, signed = false) {
  if (value == null) return "Not recorded";

  const match = /^(-?)(\d+)(?:\.(\d{1,6}))?$/.exec(
    String(value)
  );

  if (!match) return "Not recorded";

  const fraction = (match[3] || "").replace(/0+$/, "");
  const whole = match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const nonzero = /[1-9]/.test(match[2] + fraction);

  const prefix = nonzero
    ? match[1] === "-" ? "− " : signed ? "+ " : ""
    : "";

  return prefix + "RWF " + whole +
    (fraction ? "." + fraction : "");
}

function MovementFinancialImpact({ row }) {
  const complete = [
    row.costValueBefore,
    row.costValueDelta,
    row.costValueAfter,
  ].every(value =>
    value != null &&
    /^-?\d+(?:\.\d{1,6})?$/.test(String(value))
  ) && Boolean(cleanString(row.costEvidenceSource));

  const delta = complete
    ? Number(row.costValueDelta)
    : null;

  const tone = delta == null
    ? ""
    : delta > 0 ? "is-success"
    : delta < 0 ? "is-danger" : "";

  const label = delta == null
    ? "Inventory value change"
    : delta > 0 ? "Inventory value added"
    : delta < 0 ? "Inventory value removed"
    : "Inventory value change";

  return (
    <section className="svx-movement-financial"
      aria-label="Financial impact">

      <div className="svx-movement-financial-heading">
        <h3>Financial impact</h3>
        <small>Owner only</small>
      </div>

      {complete ? (
        <>
          <div className="svx-movement-financial-card">
            <small>{label}</small>
            <strong className={tone}>
              {movementCost(row.costValueDelta, true)}
            </strong>

            <dl>
              <div>
                <dt>Unit cost at movement</dt>
                <dd>{movementCost(row.unitCostSnapshot)}</dd>
              </div>
              <div>
                <dt>Value before</dt>
                <dd>{movementCost(row.costValueBefore)}</dd>
              </div>
              <div>
                <dt>Value after</dt>
                <dd>{movementCost(row.costValueAfter)}</dd>
              </div>
            </dl>
          </div>

          <p className="svx-movement-financial-caption">
            Based on recorded transaction costs,
            not current purchase prices.
          </p>
        </>
      ) : (
        <div className="svx-movement-financial-unavailable">
          <strong>Financial impact not available</strong>
          <p>Historical cost evidence was not recorded
            for this movement.</p>
        </div>
      )}
    </section>
  );
}

function MovementDetails({ row, onClose, canViewFinancialImpact }) {
  const dialog = useRef(null);
  const timer = useRef(null);
  const closing = useRef(false);
  const { formatDateTime } = useTenantDateTime();
  useEffect(() => {
    const el = dialog.current;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(timer.current);
      if (el.open) el.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  function close() {
    if (closing.current) return;
    closing.current = true;
    dialog.current.classList.add("is-closing");
    timer.current = window.setTimeout(onClose, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280);
  }
  const reason = cleanString(row.reason);
  const reasonLabel = stockAdjustmentReasons(row.type).find(item => item.value === reason)?.label || (reason ? reason.replace(/_/g, " ").toLowerCase().replace(/^./, x => x.toUpperCase()) : "Not recorded");
  const quantity = value => value == null || !Number.isFinite(Number(value)) ? "Not recorded" : formatNumber(value);
  const facts = [
    ["Reason", reasonLabel],
    ["Recorded by", changedBy(row)],
    ["Branch", cleanString(row.branch?.name) || "Not available"],
    ["Date & time", row.createdAt ? formatDateTime(row.createdAt) : "Not recorded"],
  ];
  return <dialog ref={dialog} className="svx-movement-details" aria-labelledby="svx-movement-details-title" onCancel={event => {event.preventDefault(); close();}} onClick={event => {if (event.target === dialog.current) {const r = dialog.current.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) close();}}}>
    <header><div><h2 id="svx-movement-details-title">Stock movement details</h2><p>Review the recorded changes to this product.</p></div><button type="button" aria-label="Close movement details" onClick={close}>×</button></header>
    <div className="svx-movement-details-body">
      <div className="svx-movement-details-product"><StockMovementProductPhoto row={row}/><div><strong>{productName(row)}</strong><small>{productCategory(row)}</small><span className={cx("svx-movement-details-type", `is-${stockChangeTone(row)}`)}>{stockTypeLabel(row.type)}</span></div></div>
      <div className="svx-movement-details-balances"><div><small>Before</small><strong>{quantity(row.beforeQty)}</strong></div><div><small>Change</small><strong className={`is-${stockChangeTone(row)}`}>{row.delta == null ? "Not recorded" : stockChangeValue(row)}</strong></div><div><small>After</small><strong>{quantity(row.afterQty)}</strong></div></div>
      <dl>{facts.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {canViewFinancialImpact === true && (
        <MovementFinancialImpact row={row}/>
      )}
      <h3>Additional details</h3><p className="svx-movement-details-note">{rowNote(row)}</p>
    </div>
    <footer><button type="button" onClick={close}>Close</button></footer>
  </dialog>;
}

function PageSkeleton() {
  return (
    <main className="svx-stock-activity-page">
      <div className="svx-stock-activity-shell">
        <div className="svx-stock-activity-skeleton is-hero" />
        <div className="svx-stock-activity-skeleton-grid">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="svx-stock-activity-skeleton is-list" />
      </div>
    </main>
  );
}

export default function StockAdjustments() {
  const navigate = useNavigate();
  const { dateInput } = useTenantDateTime();

  const tenantToday = dateInput(new Date());
  const tenantThirtyDaysAgo = shiftDateInput(tenantToday, -29);

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    if (!tenantToday) return;

    setFrom((current) => current || tenantThirtyDaysAgo);
    setTo((current) => current || tenantToday);
  }, [tenantThirtyDaysAgo, tenantToday]);
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [branchLabel, setBranchLabel] = useState(() => branchLabelFromStorage());

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const requestSequence = useRef(0);
  const latestLoad = useRef(null);
  const [rows, setRows] = useState([]);
  const [selectedMovement, setSelectedMovement] = useState(null);
  const [canViewFinancialImpact, setCanViewFinancialImpact] = useState(false);
  // Match the same 640px breakpoint used by the existing mobile movement cards.
  const [isMobileActivity, setIsMobileActivity] = useState(() =>
    typeof window !== "undefined" && window.matchMedia(MOBILE_STOCK_QUERY).matches
  );
  const pageSize = isMobileActivity ? MOBILE_PAGE_SIZE : DESKTOP_PAGE_SIZE;
  const [visibleCount, setVisibleCount] = useState(() => pageSize);

  useEffect(() => {
    const mq = window.matchMedia(MOBILE_STOCK_QUERY);
    const onChange = (event) => setIsMobileActivity(event.matches);
    setIsMobileActivity(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const [downloadingExcel, setDownloadingExcel] = useState(false);

  // STORVEX_STOCK_ACCEPTANCE_GUARD_20261123
  // Only the latest request may update this branch's visible movement history.
  async function load() {
    const requestId = ++requestSequence.current;
    setCanViewFinancialImpact(false);
    setLoading(true);
    setLoadError(null);

    try {
      const data = await getStockAdjustments({
        from: from || undefined,
        to: to || undefined,
        type: type || undefined,
        q: q.trim() || undefined,
        limit: 200,
      });

      if (requestId !== requestSequence.current) return;
      const authorized = data?.canViewFinancialImpact === true;
      setCanViewFinancialImpact(authorized);

      const incoming = Array.isArray(data?.adjustments)
        ? data.adjustments
        : [];

      setRows(incoming.map(row => {
        if (authorized) return row;

        const {
          unitCostSnapshot,
          costValueBefore,
          costValueDelta,
          costValueAfter,
          costEvidenceSource,
          ...operational
        } = row;

        return operational;
      }));

      setSelectedMovement(current =>
        current
          ? incoming.find(row => row.id === current.id) || null
          : null
      );
    } catch (error) {
      if (requestId !== requestSequence.current) return;
      if (handleSubscriptionBlockedError(error, { toastId: "stock-history-load-blocked" })) {
        setLoadError("Stock history is unavailable for this account.");
        setRows([]);
        return;
      }

      setLoadError(error?.message || "Could not load stock activity.");
      setRows([]);
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  }
  latestLoad.current = load;

  async function handleDownloadExcel() {
    if (downloadingExcel || rows.length === 0) return;

    setDownloadingExcel(true);

    try {
      await downloadStockAdjustmentsExcel({
        from: from || undefined,
        to: to || undefined,
        type: type || undefined,
        q: q.trim() || undefined,
      });

      toast.success("Stock activity downloaded");
    } catch (error) {
      if (handleSubscriptionBlockedError(error, { toastId: "stock-history-export-blocked" })) {
        return;
      }

      toast.error(error?.message || "Failed to download stock activity");
    } finally {
      setDownloadingExcel(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(load, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, type, q]);

  useEffect(() => {
    setVisibleCount(pageSize);
  }, [from, to, type, q, rows.length, pageSize]);

  useEffect(() => {
    function onBranchChanged() {
      setSelectedMovement(null);
      setCanViewFinancialImpact(false);
      setRows([]);
      setBranchLabel(branchLabelFromStorage());
      setVisibleCount(window.matchMedia(MOBILE_STOCK_QUERY).matches ? MOBILE_PAGE_SIZE : DESKTOP_PAGE_SIZE);
      latestLoad.current?.();
    }

    window.addEventListener("storvex:branch-changed", onBranchChanged);
    window.addEventListener("storvex:workspace-refreshed", onBranchChanged);

    return () => {
      window.removeEventListener("storvex:branch-changed", onBranchChanged);
      window.removeEventListener("storvex:workspace-refreshed", onBranchChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addedCount = rows.filter((row) => cleanString(row.type).toUpperCase() === "RESTOCK").length;
  const removedCount = rows.filter((row) => cleanString(row.type).toUpperCase() === "LOSS").length;
  const correctedCount = rows.filter((row) => cleanString(row.type).toUpperCase() === "CORRECTION").length;

  const visibleRows = rows.slice(0, visibleCount);
  const hasActiveFilters = Boolean(from || to || type || q.trim());
  function showAllMovementDates() {
    setFrom("");
    setTo("");
    setType("");
    setQ("");
  }
  const hasMore = visibleCount < rows.length;

  const stats = [
    {
      icon: FileText,
      label: "Loaded movements",
      value: loading ? "—" : formatNumber(rows.length),
      note: "Up to 200 matching records",
      tone: "blue",
    },
    {
      icon: TrendingUp,
      label: "Stock added",
      value: loading ? "—" : formatNumber(addedCount),
      note: "Restock events loaded",
      tone: "success",
    },
    {
      icon: MinusCircle,
      label: "Stock removed",
      value: loading ? "—" : formatNumber(removedCount),
      note: "Removal events loaded",
      tone: "danger",
    },
    {
      icon: SlidersHorizontal,
      label: "Count corrections",
      value: loading ? "—" : formatNumber(correctedCount),
      note: "Approved count events loaded",
      tone: "warning",
    },
  ];

  if (loading && rows.length === 0) {
    return <PageSkeleton />;
  }

  return (
    <main className="svx-stock-activity-page">
      {selectedMovement && (
        <MovementDetails
          row={selectedMovement}
          canViewFinancialImpact={canViewFinancialImpact && !loading && !loadError}
          onClose={() => setSelectedMovement(null)}
        />
      )}
      <div className="svx-stock-activity-shell">
        <header className="svx-stock-activity-hero">
          <div>
            <h1>Products &amp; Stock</h1>
            <p className="svx-stock-activity-hero-text">
              Manage products and inventory in one place
            </p>
          </div>


        </header>

        {/* STORVEX_PRODUCTS_P01_T */}
        <nav className="svx-p01-tabs" aria-label="Products and stock navigation">
          <button
            type="button"
            className="svx-p01-tab"
            onClick={() => navigate("/app/inventory")}
          >
            Products
          </button>
          <span
            className="svx-p01-tab is-active"
            aria-current="page"
          >
            Stock
          </span>
        </nav>

        <p className="svx-p01-branch-context">
          Stock movement history for <strong>{branchLabel}</strong>
        </p>

        <section className="svx-stock-activity-stats" aria-label="Stock activity summary">
          {stats.map((stat) => (
            <StatCard key={stat.label} {...stat} />
          ))}
        </section>

        <section className="svx-stock-activity-board">
          <div className="svx-stock-activity-board-head">
            <div>
              <h2>Recent stock activity</h2>
              <p>Latest recorded stock receipts, removals and approved stock-count corrections.</p>
            </div>

          <div className="svx-stock-activity-board-actions">
            <div className="svx-stock-activity-date-actions">
              <button type="button" onClick={() => {setFrom(tenantThirtyDaysAgo); setTo(tenantToday);}} disabled={from === tenantThirtyDaysAgo && to === tenantToday}>Last 30 days</button>
            <button type="button" onClick={showAllMovementDates} disabled={!hasActiveFilters}>Show all dates</button>
            </div>

{rows.length > 0 ? (
              <AsyncButton
                type="button"
                loading={downloadingExcel}
                loadingText="Downloading..."
                className="svx-stock-activity-primary-button"
                onClick={handleDownloadExcel}
              >
                <Download size={16} strokeWidth={2.35} />
                <span>Download</span>
              </AsyncButton>
            ) : null}
          </div>

          </div>

          <div className="svx-stock-activity-filters">
            <label className="svx-stock-activity-search">
              <Search size={16} strokeWidth={2.35} />
              <input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="Search product, barcode, SKU, serial..."
              />
            </label>

            <MovementTypeDropdown value={type} onChange={setType} />

            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              aria-label="From date"
            />

            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              aria-label="To date"
            />
          </div>

          {loading ? (
            <div className="svx-stock-activity-skeleton is-list" role="status" aria-label="Loading stock activity" />
          ) : loadError ? (
            <section className="svx-stock-activity-empty" role="alert">
              <h3>Stock activity unavailable</h3>
              <p>{loadError}</p>
              <button type="button" className="svx-stock-activity-reset" onClick={() => load()}>Try again</button>
            </section>
          ) : rows.length === 0 ? (
            <EmptyState filtered={hasActiveFilters} onReset={showAllMovementDates} />
          ) : (
            <>
              <ActivityTable rows={visibleRows} onOpen={setSelectedMovement} />
              <div className="svx-stock-v5-mobile-list">
                {visibleRows.map((row) => (
                  <ChangeCard key={row.id} row={row} onOpen={setSelectedMovement} />
                ))}
              </div>

              <footer className="svx-stock-activity-footer">
                <span>
                  {formatNumber(visibleRows.length)} of {formatNumber(rows.length)} movements
                  {rows.length >= 200 ? " · More may exist; refine filters" : ""}
                </span>

                {hasMore ? (
                  <button type="button" onClick={() => setVisibleCount((prev) => prev + pageSize)}>
                    Load {pageSize} more
                  </button>
                ) : null}
              </footer>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
