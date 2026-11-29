import {
  useInventoryCostAccess,
  AcquisitionCostFields,
  acquisitionError,
} from "./InventoryCostFields";
import PremiumFilterSelect from "./PremiumFilterSelect";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  defaultStockAdjustmentReason,
  stockAdjustmentReasons,
} from "../../lib/stockAdjustmentReasons";
import {
  AlertTriangle,
  ArrowLeft,
  Boxes,
  Download,
  PackageCheck,
  RefreshCw,
  Search,
  Truck,
  Warehouse,
  X,
} from "lucide-react";

import AsyncButton from "../../components/ui/AsyncButton";
import useTenantMoney from "../../hooks/useTenantMoney";
import {
  adjustStock,
  downloadReorderPdf,
  getProducts,
} from "../../services/inventoryApi";
import { handleSubscriptionBlockedError } from "../../utils/subscriptionError";
import "./Reorder.css";

const PAGE_SIZE = 10;

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

function cleanString(value) {
  const s = String(value || "").trim();
  return s || "";
}

function formatNumber(value) {
  const n = Number(value || 0);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Number.isFinite(n) ? n : 0);
}

function productStock(product) {
  return Number(product?.effectiveStockQty ?? product?.branchStockQty ?? product?.stockQty ?? 0);
}

function productName(product) {
  return cleanString(product?.name) || "Unnamed product";
}

function productCategory(product) {
  return [cleanString(product?.brand), cleanString(product?.category)].filter(Boolean).join(" • ") || "No category";
}

function branchLabelFromStorage() {
  const name = cleanString(localStorage.getItem("activeBranchName"));
  const code = cleanString(localStorage.getItem("activeBranchCode"));

  if (code && name) return `${code} • ${name}`;
  if (name) return name;
  if (code) return code;

  return "Current branch";
}

function reorderTone(product) {
  const qty = productStock(product);
  return qty <= 0 ? "danger" : "warning";
}

function reorderLabel(product) {
  return productStock(product) <= 0 ? "Out of stock" : "Low stock";
}

function stockPreview(currentQty, form) {
  const qty = Number(currentQty || 0);
  const type = cleanString(form?.type).toUpperCase();
  const quantity = Number(form?.quantity || 0);
  const newStockQty = Number(form?.newStockQty || 0);

  if (type === "RESTOCK") return qty + Math.max(0, quantity);
  if (type === "LOSS") return Math.max(0, qty - Math.max(0, quantity));
  if (type === "CORRECTION") return Math.max(0, newStockQty);

  return qty;
}

function stockActionCopy(type) {
  const value = cleanString(type).toUpperCase();

  if (value === "LOSS") {
    return {
      title: "Remove stock",
      quantityLabel: "Quantity removed",
      quantityPlaceholder: "Example: 1",
      note: "Use this for damaged, missing, expired, or written-off stock.",
    };
  }

  if (value === "CORRECTION") {
    return {
      title: "Correct count",
      quantityLabel: "Correct stock count",
      quantityPlaceholder: "Example: 6",
      note: "Use this after a physical count when the system quantity is wrong.",
    };
  }

  return {
    title: "Add stock",
    quantityLabel: "Quantity added",
    quantityPlaceholder: "Example: 10",
    note: "Use this when new stock arrives from a supplier or branch transfer.",
  };
}

function StatusText({ tone = "neutral", children }) {
  return <span className={cx("svx-restock-status-text", `is-${tone}`)}>{children}</span>;
}

function MetricCard({ icon: Icon, label, value, note, tone = "neutral" }) {
  return (
    <article className={cx("svx-restock-metric", `is-${tone}`)}>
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

function RestockCard({ product, onRestock, onView }) {
  const { formatMoney } = useTenantMoney();
  const qty = productStock(product);
  const tone = reorderTone(product);
  const lowAlert = Number(product?.minStockLevel ?? product?.lowStockAlert ?? 0);
  const suggestedQty = Math.max(1, lowAlert > 0 ? lowAlert * 2 - qty : qty <= 0 ? 5 : 1);

  return (
    <article className={cx("svx-restock-product", `is-${tone}`)}>
      <button type="button" className="svx-restock-product-main" onClick={() => onView(product)}>
        <span className="svx-restock-product-icon" aria-hidden="true">
          <Boxes size={20} strokeWidth={2.25} />
        </span>

        <span>
          <strong>{productName(product)}</strong>
          <small>{productCategory(product)}</small>
        </span>
      </button>

      <div className="svx-restock-product-data">
        <div>
          <span>Available</span>
          <strong className={cx(qty <= 0 && "is-danger")}>{formatNumber(qty)}</strong>
        </div>

        <div>
          <span>Alert level</span>
          <strong>{lowAlert > 0 ? formatNumber(lowAlert) : "Not set"}</strong>
        </div>

        <div>
          <span>Selling price</span>
          <strong>{formatMoney(product?.sellPrice || product?.price || 0)}</strong>
        </div>

        <div>
          <span>Suggested add</span>
          <strong>{formatNumber(suggestedQty)}</strong>
        </div>
      </div>

      <div className="svx-restock-product-actions">
        <StatusText tone={tone}>{reorderLabel(product)}</StatusText>

        <button type="button" className="svx-restock-secondary-action" onClick={() => onView(product)}>
          View
        </button>

        <button type="button" className="svx-restock-primary-action" onClick={() => onRestock(product, suggestedQty)}>
          <Warehouse size={16} strokeWidth={2.35} />
          Add stock
        </button>
      </div>
    </article>
  );
}

function EmptyState({ title, text }) {
  return (
    <section className="svx-restock-empty">
      <span aria-hidden="true">
        <PackageCheck size={28} strokeWidth={2.25} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
    </section>
  );
}

// STORVEX_DIRECT_RESTOCK_20261125 — existing product API; no new mutation path.
// STORVEX_RESTOCK_PREMIUM_20261125
function RestockProductPicker({ open, product, saving, onSelect, branch }) {
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const searchRef = useRef(null);
  const previousProduct = useRef(product);
  useEffect(() => {
    const returning = open && previousProduct.current && !product;
    previousProduct.current = product;
    if (!returning) return;
    const frame = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, product]);
  useEffect(() => { if (open) { setLoading(true); setQuery(""); setProducts([]); setError(""); } }, [open]);
  useEffect(() => {
    if (!open || product) return undefined;
    let cancelled = false;
    setLoading(true); setError(""); setProducts([]);
    const timer = window.setTimeout(async () => {
      try {
        const term = query.trim();
        const requests = term ? [getProducts({ active: true, limit: 50, sort: "name", q: term })] : [getProducts({ active: true, limit: 5, outOfStock: true, sort: "name" }), getProducts({ active: true, limit: 5, lowStock: true, threshold: 5, sort: "stock_low" }), getProducts({ active: true, limit: 5, sort: "name" })];
        const results = await Promise.all(requests);
        const unique = [...new Map(results.flatMap(r => Array.isArray(r?.products) ? r.products : []).map(item => [item.id, item])).values()];
        if (!cancelled) setProducts(
          term
            ? unique
            : [...unique]
                .sort((a, b) =>
                  productStock(a) - productStock(b) ||
                  productName(a).localeCompare(productName(b))
                )
                .slice(0, 5)
        );
      } catch (err) {
        if (!cancelled) { setError("Could not load products. Please try again."); handleSubscriptionBlockedError(err, { toastId: "restock-product-picker-blocked" }); }
      } finally { if (!cancelled) setLoading(false); }
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [open, product, query, branch, retry]);
  function thumb(item) {
    const url = [item?.imageUrl, item?.thumbnailUrl, item?.image?.url, item?.images?.[0]?.url, typeof item?.images?.[0] === "string" ? item.images[0] : null].find(v => typeof v === "string" && v.trim());
    return <span className="svx-premium-thumb"><Boxes size={19} aria-hidden="true" />{url && <img src={url} alt="" onError={e => { e.currentTarget.style.display = "none"; }} />}</span>;
  }
  function meta(item) { return [...new Set([cleanString(item?.brand), cleanString(item?.category)].filter(Boolean))].join(" / "); }
  const branchName = cleanString(localStorage.getItem("activeBranchName")) || "Current branch";
  return <section className="svx-direct-restock-picker" aria-label={product ? "Selected product" : "Product selection"}>
    <div className="svx-premium-branch"><span><Warehouse size={20} aria-hidden="true" /></span><div><small>Receiving branch</small><strong>{branchName}</strong></div></div>
    {product ? <div className="svx-direct-restock-selected" key="selected">
      {thumb(product)}<div className="svx-premium-product-copy"><strong>{productName(product)}</strong><small>{meta(product)}</small></div>
      <button type="button" disabled={saving || !open} onClick={() => { setLoading(true); setError(""); onSelect(null); requestAnimationFrame(() => searchRef.current?.focus()); }}>Change</button>
    </div> : <div className="svx-premium-selection" key="selection">
      <div className="svx-direct-restock-label">Select product <span aria-hidden="true">*</span></div>
      <label className="svx-direct-restock-search"><Search size={17} aria-hidden="true" /><input ref={searchRef} aria-label="Search products" type="search" placeholder="Search products" value={query} disabled={!open || saving} onChange={e => { setLoading(true); setError(""); setQuery(e.target.value); }} onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} /></label>
      <div className="svx-premium-list-heading"><strong>{query.trim() ? "Search results" : "Products"}{!loading && !error ? ` (${products.length})` : ""}</strong>{!query.trim() && <small>Lowest stock first</small>}</div>
      <div className="svx-direct-restock-results" aria-busy={loading}>
        {loading ? <div className="svx-restock-picker-skeleton" role="status" aria-label="Loading products">
          {Array.from({ length: 5 }, (_, index) => (
            <div className="svx-restock-picker-skeleton-row" key={index} aria-hidden="true">
              <span className="svx-restock-picker-skeleton-photo" />
              <span className="svx-restock-picker-skeleton-copy"><span /><span /></span>
              <span className="svx-restock-picker-skeleton-stock" />
            </div>
          ))}
        </div> : error ? <div role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(n => n + 1)}>Try again</button></div> : products.length ? products.map(item => <button type="button" key={item.id} disabled={!open || saving} onClick={() => onSelect(item)}>{thumb(item)}<span className="svx-premium-product-copy"><strong>{productName(item)}</strong><small>{meta(item)}</small></span><span className={cx("svx-direct-restock-available", productStock(item) <= 0 && "is-out")}>{formatNumber(productStock(item))} in stock</span></button>) : <p role="status">No matching products.</p>}
      </div>
      {!loading && !error && query.trim() && products.length >= 50 && <small className="svx-direct-restock-hint">Refine your search to see more specific results.</small>}
    </div>}
  </section>;
}

function StockDrawer({
  costAccess,
  open,
  product,
  form,
  saving,
  onClose,
  onChange,
  onSubmit,
  picker = null,
  onBack,
}) {
  // STORVEX_RESTOCK_POLISH_20261125
  const [mounted, setMounted] = useState(false);
  const [entered, setEntered] = useState(false);
  const retained = useRef(null);
  const drawerRef = useRef(null);
  const triggerRef = useRef(null);
  if (open && (product || picker)) retained.current = { product, form, picker };
  useEffect(() => {
    if (open) {
      triggerRef.current = document.activeElement;
      setMounted(true);
      let next;
      const frame = requestAnimationFrame(() => { next = requestAnimationFrame(() => setEntered(true)); });
      return () => { cancelAnimationFrame(frame); if (next) cancelAnimationFrame(next); };
    }
    setEntered(false);
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300;
    const timer = setTimeout(() => {
      setMounted(false);
      triggerRef.current?.focus?.();
    }, delay);
    return () => clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    if (entered && open) drawerRef.current?.querySelector(".svx-restock-stock-close")?.focus();
  }, [entered, open]);
  if ((!open && !mounted) || !retained.current || typeof document === "undefined") return null;
  product = open ? product : retained.current.product;
  picker = open ? picker : retained.current.picker;
  form = open ? form : retained.current.form;

  const currentQty = productStock(product);
  const type = cleanString(form.type).toUpperCase();
  const copy = stockActionCopy(type);
  const previewQty = stockPreview(currentQty, form);

  return createPortal(
    <div className={cx("svx-restock-stock-layer", entered && open && "is-entered")} role="dialog" aria-modal="true" aria-label={picker ? "Restock" : "Update stock"}>
      <button
        type="button"
        className="svx-restock-stock-backdrop"
        aria-label="Close update stock"
        tabIndex={-1}
        onClick={onClose}
        disabled={saving}
      />

      <form ref={drawerRef} className={cx("svx-restock-stock-drawer", picker && "svx-premium-restock", picker && product && "has-product")} onSubmit={open ? onSubmit : (event) => event.preventDefault()} onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const nodes = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')].filter(node => node.getClientRects().length);
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
        <header className="svx-restock-stock-head">
          <div>
            <span>Stock movement</span>
            <div className="svx-restock-heading-row">
              {picker && product && <button type="button" className="svx-restock-back-icon" aria-label="Back to product search" title="Back to product search" disabled={saving || !open} onClick={onBack}><ArrowLeft size={20} aria-hidden="true" /></button>}
              <h2>{picker ? "Restock" : "Update stock"}</h2>
            </div>
            <p>{picker ? "Add received stock to your inventory." : productName(product)}</p>
          </div>

          <button type="button" onClick={onClose} className="svx-restock-stock-close" disabled={saving}>
            <X size={18} strokeWidth={2.4} />
          </button>
        </header>

        {picker}
        {product && <>
        <section className="svx-restock-stock-current">
          <div>
            <span>Current stock</span>
            <strong>{formatNumber(currentQty)}</strong>
          </div>

          <div className="svx-restock-stock-arrow">›</div>

          <div>
            <span>{picker ? "Stock after restock" : "After update"}</span>
            <strong>{formatNumber(previewQty)}</strong>
          </div>
        </section>

        {!picker && <section className="svx-restock-mode-grid" aria-label="Stock movement type">
          {[
            { value: "RESTOCK", label: "Restock", text: "New stock arrived" },
            { value: "LOSS", label: "Loss", text: "Stock left without sale" },

          ].map((item) => (
            <button
              key={item.value}
              type="button"
              className={cx("svx-restock-mode", type === item.value && "is-active")}
              onClick={() => onChange("type", item.value)}
              disabled={saving}
            >
              <strong>{item.label}</strong>
              <span>{item.text}</span>
            </button>
          ))}
        </section>}

        <div hidden={!!picker} className="svx-restock-stock-note">
          <AlertTriangle size={17} strokeWidth={2.35} />
          <span>{copy.note}</span>
        </div>

        <div className="svx-restock-stock-form">
          {type === "CORRECTION" ? (
            <label>
              <span>{copy.quantityLabel}</span>
              <input
                type="number"
                min="0"
                value={form.newStockQty}
                onChange={(event) => onChange("newStockQty", event.target.value)}
                placeholder={copy.quantityPlaceholder}
                disabled={saving}
              />
            </label>
          ) : (
            <label>
              <span>{picker ? "Quantity received *" : copy.quantityLabel}</span>
              <div className={picker ? "svx-premium-stepper" : undefined}>
              {picker && <button type="button" aria-label="Decrease quantity" disabled={saving || !open || Number(form.quantity) <= 1} onClick={() => onChange("quantity", Math.max(1, Number(form.quantity || 1) - 1))}>−</button>}
              <input
                type="number"
                min="1"
                value={form.quantity}
                onChange={(event) => onChange("quantity", event.target.value)}
                placeholder={copy.quantityPlaceholder}
                disabled={saving}
              />
              {picker && <button type="button" aria-label="Increase quantity" disabled={saving || !open} onClick={() => onChange("quantity", Number(form.quantity || 0) + 1)}>+</button>}
              </div>
            </label>
          )}

          <PremiumFilterSelect
            label="Reason"
            value={form.reason}
            options={stockAdjustmentReasons(type)}
            onChange={(value) => onChange("reason", value)}
            disabled={saving || !open}
            required
            drawer
          />

          <AcquisitionCostFields
              form={form}
              currentQty={productStock(product)}
              access={costAccess}
              onChange={onChange}
              saving={saving}
            />
<label>
            <span>Additional details {form.reason === "OTHER" ? "(required)" : "(optional)"}</span>
            <textarea
              value={form.note}
              onChange={(event) => onChange("note", event.target.value)}
              placeholder="Example: Supplier delivery received."
              disabled={saving}
            />
          </label>
        </div>

        </>}
        <footer className="svx-restock-stock-actions">
          <button type="button" onClick={onClose} disabled={saving} className="svx-restock-cancel-button">
            Cancel
          </button>



<AsyncButton
            type="submit"
            loading={saving}
            disabled={!product || !open}
            loadingText="Saving..."
            className="svx-restock-save-button"
          >
            {picker ? "Save restock" : "Save stock update"}
          </AsyncButton>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

function PageSkeleton() {
  return (
    <div className="svx-restock-page">
      <div className="svx-restock-shell">
        <div className="svx-restock-skeleton is-hero" />
        <div className="svx-restock-skeleton-grid">
          <span />
          <span />
          <span />
        </div>
        <div className="svx-restock-skeleton is-list" />
      </div>
    </div>
  );
}

function Reorder({ drawerOnly = false, requestedOpen = false, onRequestClose, onSaved } = {}) {
  const navigate = useNavigate();

  const [threshold, setThreshold] = useState(5);
  const [loading, setLoading] = useState(true);
  const [outRows, setOutRows] = useState([]);
  const [lowRows, setLowRows] = useState([]);
  const [tab, setTab] = useState("OUT");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [downloading, setDownloading] = useState(false);
  const [activeBranchLabel, setActiveBranchLabel] = useState(() => branchLabelFromStorage());

  const [stockOpen, setStockOpen] = useState(false);
  const [stockProduct, setStockProduct] = useState(null);
  const [stockSaving, setStockSaving] = useState(false);
  const costAccess = useInventoryCostAccess(stockOpen);
  const [stockForm, setStockForm] = useState({
    type: "RESTOCK",
    quantity: 1,
    newStockQty: 0,
    reason:
      defaultStockAdjustmentReason("RESTOCK"),
    note: "",
  });

  useEffect(() => {
    if (drawerOnly && requestedOpen) {
      setStockProduct(null);
      setStockForm({ type: "RESTOCK", quantity: "", newStockQty: 0, reason: defaultStockAdjustmentReason("RESTOCK"), note: "" });
      setActiveBranchLabel(branchLabelFromStorage());
      setStockOpen(true);
    }
  }, [drawerOnly, requestedOpen]);

  useEffect(() => {
    if (!drawerOnly || !stockOpen) return undefined;
    function onBranchChanged() {
      if (stockSaving) return;
      toast.error("Branch changed. Reopen Restock to continue.");
      closeStockDrawer();
    }
    window.addEventListener("storvex:branch-changed", onBranchChanged);
    return () => window.removeEventListener("storvex:branch-changed", onBranchChanged);
  }, [drawerOnly, stockOpen, stockSaving]);

  function selectRestockProduct(product) {
    setStockProduct(product);
    setStockForm({ type: "RESTOCK", quantity: "", newStockQty: productStock(product), reason: defaultStockAdjustmentReason("RESTOCK"), note: "" });
  }

  async function load() {
    setLoading(true);

    try {
      const safeThreshold =
        Number.isFinite(Number(threshold)) && Number(threshold) >= 0
          ? Math.floor(Number(threshold))
          : 5;

      const [outRes, lowRes] = await Promise.all([
        getProducts({
          outOfStock: true,
          active: true,
          limit: 200,
          sort: "name",
        }),
        getProducts({
          lowStock: true,
          threshold: safeThreshold,
          active: true,
          limit: 200,
          sort: "stock_low",
        }),
      ]);

      setOutRows(Array.isArray(outRes?.products) ? outRes.products : []);
      setLowRows(Array.isArray(lowRes?.products) ? lowRes.products : []);
    } catch (error) {
      if (handleSubscriptionBlockedError(error, { toastId: "reorder-load-blocked" })) {
        return;
      }

      toast.error(error?.message || "Failed to load restock list");
      setOutRows([]);
      setLowRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (drawerOnly) return undefined;
    const timer = window.setTimeout(load, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threshold, drawerOnly]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [tab, threshold, outRows.length, lowRows.length]);

  useEffect(() => {
    if (drawerOnly) return undefined;
    function onBranchChanged() {
      setActiveBranchLabel(branchLabelFromStorage());
      setVisibleCount(PAGE_SIZE);
      load();
    }

    window.addEventListener("storvex:branch-changed", onBranchChanged);
    window.addEventListener("storvex:workspace-refreshed", onBranchChanged);

    return () => {
      window.removeEventListener("storvex:branch-changed", onBranchChanged);
      window.removeEventListener("storvex:workspace-refreshed", onBranchChanged);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOnly]);

  useEffect(() => {
    if (!stockOpen) return undefined;

    function onEscape(event) {
      if (event.key === "Escape" && !event.defaultPrevented && !stockSaving) closeStockDrawer();
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onEscape);
    };
  }, [stockOpen, stockSaving]);

  async function handleDownloadPdf() {
    if (downloading) return;

    setDownloading(true);

    try {
      await downloadReorderPdf({ threshold });
      toast.success("Restock list downloaded");
    } catch (error) {
      if (handleSubscriptionBlockedError(error, { toastId: "reorder-pdf-blocked" })) {
        return;
      }

      toast.error(error?.message || "Failed to download restock list");
    } finally {
      setDownloading(false);
    }
  }

  function openStockDrawer(product, suggestedQty = 1) {
    setStockProduct(product);
    setStockForm({
      type: "RESTOCK",
      quantity: Math.max(1, Number(suggestedQty || 1)),
      newStockQty: productStock(product),
      reason:
      defaultStockAdjustmentReason("RESTOCK"),
      note: "",
    });
    setStockOpen(true);
  }

  function closeStockDrawer() {
    if (stockSaving) return;
    setStockOpen(false);
    setStockProduct(null);
    if (drawerOnly) onRequestClose?.();
  }

  function updateStockForm(key, value) {
    if (
      key === "type" &&
      !["RESTOCK", "LOSS"].includes(value)
    ) return;

    setStockForm((current) => ({
      ...current,
      [key]: value,
      ...(key === "type"
        ? {
            acquisitionUnitCost: "",
            acquisitionEvidenceReference: "",

            quantity: current.quantity || 1,
            reason:
              defaultStockAdjustmentReason(
                value,
              ),
          }
        : {}),
    }));
  }

  function validateStockForm() {
    if (!stockProduct) return false;

    const type = cleanString(stockForm.type).toUpperCase();
    const quantity = Number(stockForm.quantity);
    const newStockQty = Number(stockForm.newStockQty);
    const currentQty = productStock(stockProduct);

    const costError = acquisitionError(
      stockForm, currentQty, costAccess
    );

    if (costError) {
      toast.error(costError);
      return false;
    }

    const reason = cleanString(
      stockForm.reason,
    ).toUpperCase();

    if (!reason) {
      toast.error(
        "Choose a reason for this stock update",
      );
      return false;
    }

    if (
      reason === "OTHER" &&
      !cleanString(stockForm.note)
    ) {
      toast.error(
        "Explain the stock update when Other is selected",
      );
      return false;
    }

    if (!["RESTOCK", "LOSS"].includes(type)) {
      toast.error("Choose a stock movement type");
      return false;
    }

    if (type === "CORRECTION") {
      if (!Number.isFinite(newStockQty) || newStockQty < 0) {
        toast.error("Enter the correct stock count");
        return false;
      }

      return true;
    }

    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast.error("Enter a valid quantity");
      return false;
    }

    if (type === "LOSS" && quantity > currentQty) {
      toast.error("You cannot remove more stock than available");
      return false;
    }

    return true;
  }

  async function submitStockChange(event) {
    event.preventDefault();

    if (stockSaving || !stockOpen || !stockProduct || !validateStockForm()) return;
    if (drawerOnly && branchLabelFromStorage() !== activeBranchLabel) {
      toast.error("The active branch changed. Reopen Restock before saving.");
      closeStockDrawer();
      return;
    }

    const type = cleanString(stockForm.type).toUpperCase();

    setStockSaving(true);

    try {
      const payload =
        type === "CORRECTION"
          ? {
              type: "CORRECTION",
              newStockQty: Number(stockForm.newStockQty),
              reason: stockForm.reason,
              note: cleanString(stockForm.note),
            }
          : {
              type,
              quantity: Number(stockForm.quantity),
              reason: stockForm.reason,
              note: cleanString(stockForm.note),
            };

      await adjustStock(stockProduct.id, {
        ...payload,
        ...(costAccess.active && costAccess.owner ? {
          acquisitionUnitCost: stockForm.acquisitionUnitCost,
          acquisitionEvidenceReference: stockForm.acquisitionEvidenceReference,
        } : {}),
      });

      toast.success("Stock updated");
      setStockOpen(false);
      setStockProduct(null);
      if (drawerOnly) {
        onRequestClose?.();
        onSaved?.();
      } else {
        await load();
      }
    } catch (error) {
      if (handleSubscriptionBlockedError(error, { toastId: "reorder-stock-change-blocked" })) {
        return;
      }

      toast.error(error?.message || "Failed to update stock");
    } finally {
      setStockSaving(false);
    }
  }

  function openProduct(product) {
    if (!product?.id) return;
    navigate(`/app/inventory/${product.id}`);
  }

  const rows = tab === "OUT" ? outRows : lowRows;
  const visibleRows = rows.slice(0, visibleCount);
  const hasMore = visibleCount < rows.length;
  const urgentCount = outRows.length + lowRows.length;

  const summaryCards = useMemo(
    () => [
      {
        icon: AlertTriangle,
        label: "Out of stock",
        value: loading ? "—" : formatNumber(outRows.length),
        note: "Cannot be sold now",
        tone: "danger",
      },
      {
        icon: Boxes,
        label: "Low stock",
        value: loading ? "—" : formatNumber(lowRows.length),
        note: "May run out soon",
        tone: "warning",
      },
      {
        icon: Truck,
        label: "Needs action",
        value: loading ? "—" : formatNumber(urgentCount),
        note: activeBranchLabel,
        tone: urgentCount > 0 ? "blue" : "success",
      },
    ],
    [activeBranchLabel, loading, lowRows.length, outRows.length, urgentCount],
  );

  if (drawerOnly) return <StockDrawer costAccess={costAccess}
    open={stockOpen} product={stockProduct} form={stockForm} saving={stockSaving}
    onClose={closeStockDrawer} onChange={updateStockForm} onSubmit={submitStockChange}
    onBack={() => selectRestockProduct(null)}
    picker={<RestockProductPicker open={stockOpen} product={stockProduct} saving={stockSaving} onSelect={selectRestockProduct} branch={activeBranchLabel} />}
  />;

  if (loading && outRows.length === 0 && lowRows.length === 0) {
    return <PageSkeleton />;
  }

  return (
    <main className="svx-restock-page">
      <div className="svx-restock-shell">
        <StockDrawer costAccess={costAccess}
          open={stockOpen}
          product={stockProduct}
          form={stockForm}
          saving={stockSaving}
          onClose={closeStockDrawer}
          onChange={updateStockForm}
          onSubmit={submitStockChange}
        />

        <header className="svx-restock-hero">
          <div>
            <button type="button" className="svx-restock-back" onClick={() => navigate("/app/inventory")}>
              <ArrowLeft size={18} strokeWidth={2.4} />
              <span>Inventory</span>
            </button>

            <h1>Restock</h1>
            <p className="svx-restock-hero-text">
              Only products that are out of stock or close to running out in{" "}
              <strong>{activeBranchLabel}</strong>.
            </p>
          </div>

          <div className="svx-restock-hero-actions">
            <AsyncButton
              type="button"
              loading={loading}
              loadingText="Refreshing..."
              className="svx-restock-secondary-button"
              onClick={load}
            >
              <RefreshCw size={16} strokeWidth={2.35} />
              <span>Refresh</span>
            </AsyncButton>

            {urgentCount > 0 ? (
              <AsyncButton
                type="button"
                loading={downloading}
                loadingText="Downloading..."
                className="svx-restock-primary-button"
                onClick={handleDownloadPdf}
              >
                <Download size={16} strokeWidth={2.35} />
                <span>Download</span>
              </AsyncButton>
            ) : null}
          </div>
        </header>

        <section className="svx-restock-metrics" aria-label="Restock summary">
          {summaryCards.map((card) => (
            <MetricCard key={card.label} {...card} />
          ))}
        </section>

        <section className="svx-restock-board">
          <div className="svx-restock-board-head">
            <div>
              <h2>Products needing restock</h2>
              <p>Review what needs attention first, then add stock from the same screen.</p>
            </div>

            <label className="svx-restock-threshold">
              <span>Low stock alert</span>
              <input
                type="number"
                min="0"
                value={threshold}
                onChange={(event) => setThreshold(event.target.value)}
              />
            </label>
          </div>

          <div className="svx-restock-tabs" role="tablist" aria-label="Restock filters">
            <button
              type="button"
              className={cx(tab === "OUT" && "is-active is-danger")}
              onClick={() => setTab("OUT")}
            >
              Out of stock
              <span>{formatNumber(outRows.length)}</span>
            </button>

            <button
              type="button"
              className={cx(tab === "LOW" && "is-active is-warning")}
              onClick={() => setTab("LOW")}
            >
              Low stock
              <span>{formatNumber(lowRows.length)}</span>
            </button>
          </div>

          <div className="svx-restock-search-note">
            <Search size={16} strokeWidth={2.35} />
            <span>
              Showing {formatNumber(visibleRows.length)} of {formatNumber(rows.length)} item
              {rows.length === 1 ? "" : "s"}.
            </span>
          </div>

          {rows.length === 0 ? (
            <EmptyState
              title="Nothing needs restocking right now."
              text="All products in this branch are above the current stock alert."
            />
          ) : (
            <>
              <div className="svx-restock-list">
                <div className="svx-restock-table-head" aria-hidden="true"><span>Product</span><span>Available</span><span>Alert level</span><span>Selling price</span><span>Suggested add</span><span>Status / Actions</span></div>
                {visibleRows.map((product) => (
                  <RestockCard
                    key={product.id}
                    product={product}
                    onRestock={openStockDrawer}
                    onView={openProduct}
                  />
                ))}
              </div>

              <footer className="svx-restock-footer">
                <span>
                  Showing {formatNumber(visibleRows.length)} of {formatNumber(rows.length)}
                </span>

                {hasMore ? (
                  <button type="button" onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}>
                    Load 10 more
                  </button>
                ) : (
                  <strong>End of list</strong>
                )}
              </footer>
            </>
          )}
        </section>

      </div>
    </main>
  );
}

// Preserve the former route as a compatibility redirect, not a separate screen.
export default function ReorderRoute() {
  const navigate = useNavigate();
  useEffect(() => { navigate("/app/products?restock=1", { replace: true }); }, [navigate]);
  return null;
}
export function WorkspaceRestockDrawer(props) { return <Reorder drawerOnly {...props} />; }

// STORVEX_RESTOCK_LOWEST_FIVE
