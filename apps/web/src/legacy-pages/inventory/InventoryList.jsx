import { getInventoryProductImages, getProductImageUrl } from "../../utils/productImages";
import PremiumFilterSelect from "./PremiumFilterSelect";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  defaultStockAdjustmentReason,
  stockAdjustmentReasons,
} from "../../lib/stockAdjustmentReasons";
import {
  getActiveBranchId,
} from "../../services/apiClient";
import inventoryApi from "../../services/inventoryApi";
import useTenantMoney from "../../hooks/useTenantMoney";
import "./Inventory.css";

const DEFAULT_PAGE_SIZE = 5;

const DEFAULT_STOCK_FORM = {
  type: "RESTOCK",
  quantity: 1,
  newStockQty: 0,
  reason:
      defaultStockAdjustmentReason("RESTOCK"),
  note: "",
};

const CATEGORY_LABELS = {
  ELECTRONICS: "Electronics",
  HARDWARE: "Hardware",
  HOME_KITCHEN: "Home & kitchen",
  LIGHTING: "Lighting",
  SPARE_PARTS: "Spare parts",
};

function cn(...xs) {
  return xs.filter(Boolean).join(" ");
}

function formatNumber(value) {
  const n = Number(value || 0);
  return new Intl.NumberFormat("en").format(Number.isFinite(n) ? n : 0);
}

function cleanString(value) {
  const s = String(value || "").trim();
  return s || "";
}

function productStock(product) {
  return Number(product?.effectiveStockQty ?? product?.branchStockQty ?? product?.stockQty ?? 0);
}

function branchStock(product) {
  return Number(product?.branchStockQty ?? product?.effectiveStockQty ?? product?.stockQty ?? 0);
}

function productImage(product) {
  const primary = getInventoryProductImages(product)[0] || null;
  return getProductImageUrl(primary);
}

function productInitial(product) {
  const name = cleanString(product?.name);
  return name ? name.slice(0, 1).toUpperCase() : "P";
}

function categoryText(product) {
  return (
    cleanString(product?.category) ||
    cleanString(product?.listingCategory) ||
    cleanString(product?.subcategory) ||
    "Uncategorized"
  );
}

function productStatus(product) {
  const qty = productStock(product);
  const min = Number(product?.minStockLevel ?? 0);

  if (qty <= 0) {
    return {
      label: "Out of Stock",
      tone: "out",
      alertText: `${formatNumber(qty)} left`,
    };
  }

  if (min > 0 && qty <= min) {
    return {
      label: "Low Stock",
      tone: "low",
      alertText: `${formatNumber(qty)} left`,
    };
  }

  return {
    label: "In Stock",
    tone: "good",
    alertText: `${formatNumber(qty)} left`,
  };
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

  if (value === "RESTOCK") {
    return {
      title: "Add stock",
      quantityLabel: "Quantity added",
      quantityPlaceholder: "Example: 10",
      note: "Use this when new stock arrives from a supplier or branch transfer.",
    };
  }

  if (value === "LOSS") {
    return {
      title: "Remove stock",
      quantityLabel: "Quantity removed",
      quantityPlaceholder: "Example: 1",
      note: "Use this for damaged, missing, expired, or written-off stock.",
    };
  }

  return {
    title: "Correct count",
    quantityLabel: "Correct stock count",
    quantityPlaceholder: "Example: 6",
    note: "Use this after a physical count when the system quantity is wrong.",
  };
}


function activeBranchNameFromStorage() {
  const name = cleanString(localStorage.getItem("activeBranchName"));
  const code = cleanString(localStorage.getItem("activeBranchCode"));

  if (code && name) return `${code} • ${name}`;
  if (name) return name;
  if (code) return code;

  return "this branch";
}

function Sparkline({ tone = "blue" }) {
  return (
    <svg className={cn("svx-inventory-sparkline", `svx-inventory-sparkline--${tone}`)} viewBox="0 0 100 50" aria-hidden="true">
      <polyline
        points="0,40 13,31 25,35 39,20 53,28 68,15 82,9 100,4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" strokeLinecap="round" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
    </svg>
  );
}


function BoxIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.9">
      <path d="M21 8l-9-5-9 5 9 5 9-5Z" />
      <path d="M3 11v8l9 5 9-5v-8" />
      <path d="M12 13v8" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.9">
      <path d="M6 8h12l-1 12H7L6 8Z" />
      <path d="M9 8a3 3 0 0 1 6 0" />
      <path d="M9 13h6" strokeLinecap="round" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.9">
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.9">
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 9v5" strokeLinecap="round" />
      <path d="M12 17h.01" strokeLinecap="round" />
    </svg>
  );
}

function EditIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9">
      <path d="M4 20h4l11-11a2.8 2.8 0 0 0-4-4L4 16v4Z" />
      <path d="m13.5 6.5 4 4" />
    </svg>
  );
}


function ViewIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9">
      <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  );
}

function StockIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9">
      <path d="M12 4v16" strokeLinecap="round" />
      <path d="M7 9l5-5 5 5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 20h14" strokeLinecap="round" />
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4">
      <path d="M12 5h.01M12 12h.01M12 19h.01" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
    </svg>
  );
}

function SkeletonLine({ className = "" }) {
  return <div className={cn("animate-pulse rounded-[6px] bg-[var(--inventory-line-soft)]", className)} />;
}

function PageSkeleton() {
  return (
    <main className="svx-inventory-page">
      <section className="svx-inventory-shell">
        <SkeletonLine className="h-10 w-72 rounded-[18px]" />
        <SkeletonLine className="mt-4 h-4 w-full max-w-xl" />

        <div className="mt-8 grid gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((item) => (
            <SkeletonLine key={item} className="h-32 rounded-[22px]" />
          ))}
        </div>

        <div className="mt-6 grid gap-4">
          <SkeletonLine className="h-32 rounded-[22px]" />
        </div>

        <SkeletonLine className="mt-6 h-96 rounded-[22px]" />
      </section>
    </main>
  );
}

function AsyncButton({
  loading,
  children,
  className = "",
  disabled,
  type = "button",
  ...props
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn("svx-inventory-button", className)}
      {...props}
    >
      {loading ? <span className="svx-inventory-spinner" /> : null}
      {children}
    </button>
  );
}

function MetricCard({ label, value, sub, tone = "blue", icon }) {
  return (
    <article className="svx-inventory-metric">
      <div className="svx-inventory-metric-left">
        <div className={cn("svx-inventory-icon-box", `svx-inventory-icon-box--${tone}`)}>
          {icon}
        </div>

        <div className="min-w-0">
          <p className="svx-inventory-metric-label">{label}</p>
          <div className="svx-inventory-metric-value">{value}</div>
          {sub ? (
            <p
              className={cn(
                "svx-inventory-metric-change",
                tone === "blue" && "is-blue",
                tone === "green" && "is-up",
                tone === "orange" && "is-orange",
                tone === "red" && "is-down",
              )}
            >
              {sub}
            </p>
          ) : null}
        </div>
      </div>

      <Sparkline tone={tone} />
    </article>
  );
}

function StatusText({ product }) {
  const status = productStatus(product);

  return (
    <span className={cn("svx-inventory-status-text", `svx-inventory-status-text--${status.tone}`)}>
      {status.label}
    </span>
  );
}

function ProductThumb({ product }) {
  const image = productImage(product);
  const [imageFailed, setImageFailed] = useState(false);

  if (image && !imageFailed) {
    return (
      <span className="svx-inventory-product-thumb">
        <img
          src={image}
          alt={product?.name || "Product"}
          onError={() => setImageFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      className="svx-inventory-product-thumb is-fallback"
      aria-label={`${product?.name || "Product"} image unavailable`}
    >
      {productInitial(product)}
    </span>
  );
}


function Field({ label, required, children, className = "" }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-[12px] font-black uppercase tracking-[0.12em] text-[var(--color-text-muted)]">
        {label}
        {required ? <span className="text-red-500"> *</span> : null}
      </span>
      {children}
    </label>
  );
}

function StockAdjustmentModal({
  open,
  product,
  form,
  setForm,
  saving,
  onClose,
  onSubmit,
}) {
  const [rendered, setRendered] = useState(Boolean(open));
  const [closing, setClosing] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reasonIndex, setReasonIndex] = useState(0);
  const reasonRef = useRef(null);
  const drawerRef = useRef(null);
  const reasonOptions = stockAdjustmentReasons(cleanString(form.type).toUpperCase());

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return undefined;
    }
    if (!rendered) return undefined;
    setClosing(true);
    const timeout = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 260);
    return () => window.clearTimeout(timeout);
  }, [open, rendered]);

  useEffect(() => {
    if (!reasonOpen) return undefined;
    const onOutside = (event) => {
      if (!reasonRef.current?.contains(event.target)) setReasonOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [reasonOpen]);

  useEffect(() => { setReasonOpen(false); }, [form.type]);

  // A newly opened drawer must start at its heading, even if the previous
  // session scrolled to the action buttons before closing.
  useEffect(() => {
    if (open && drawerRef.current) drawerRef.current.scrollTop = 0;
  }, [open, product?.id]);

  if (!rendered || !product || typeof document === "undefined") return null;

  function reasonKeyDown(event) {
    if (event.key === "Escape") {
      if (reasonOpen) { event.stopPropagation(); setReasonOpen(false); }
      return;
    }
    if (event.key === "Tab") { setReasonOpen(false); return; }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!reasonOptions.length) return;
      if (!reasonOpen) {
        const selected = reasonOptions.findIndex((option) => option.value === form.reason);
        setReasonIndex(Math.max(0, selected));
        setReasonOpen(true);
      } else {
        setReasonIndex((index) => event.key === "Home" ? 0 : event.key === "End" ? reasonOptions.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + reasonOptions.length) % reasonOptions.length);
      }
    }
    if ((event.key === "Enter" || event.key === " ") && reasonOpen) {
      event.preventDefault();
      const selected = reasonOptions[reasonIndex];
      if (selected) update("reason", selected.value);
      setReasonOpen(false);
    }
  }

  function update(key, value) {
    setForm((prev) => ({
      ...prev,
      [key]: value,
      ...(key === "type"
        ? {
            acquisitionUnitCost: "",
            acquisitionEvidenceReference: "",

            quantity: prev.quantity || 1,
            reason:
              defaultStockAdjustmentReason(
                value,
              ),
          }
        : {}),
    }));
  }

  const currentQty = branchStock(product);
  const type = cleanString(form.type).toUpperCase();
  const copy = stockActionCopy(type);
  const previewQty = stockPreview(currentQty, form);

  return createPortal(
    <div className={cn("svx-inventory-stock-drawer-layer", closing && "is-closing")} role="dialog" aria-modal="true" aria-label="Update stock">
      <button
        type="button"
        className="svx-inventory-stock-backdrop"
        aria-label="Close stock drawer"
        onClick={onClose}
        disabled={saving}
      />

      <form ref={drawerRef} className="svx-inventory-stock-drawer" onSubmit={onSubmit}>
        <header className="svx-inventory-stock-head">
          <div className="svx-inventory-stock-product-image" aria-hidden="true">
            {productImage(product) ? (
              <img src={productImage(product)} alt="" />
            ) : (
              <span>{productInitial(product)}</span>
            )}
          </div>
          <div>
            <span>Stock movement</span>
            <h2>Update stock</h2>
            <p>{product.name}</p>
          </div>

          <button type="button" onClick={onClose} className="svx-inventory-stock-close" disabled={saving}>
            <CloseIcon />
          </button>
        </header>

        <section className="svx-inventory-stock-current">
          <div>
            <span>Current stock</span>
            <strong>{formatNumber(currentQty)}</strong>
          </div>

          <div className="svx-inventory-stock-arrow">›</div>

          <div>
            <span>After update</span>
            <strong>{formatNumber(previewQty)}</strong>
          </div>
        </section>

        <h3 className="svx-inventory-stock-movement-heading">Stock movement type</h3>
        <section className="svx-inventory-stock-mode-grid" aria-label="Stock movement type">
          {[
            { value: "RESTOCK", label: "Restock", text: "New stock arrived" },
            { value: "LOSS", label: "Loss", text: "Stock left without sale" },

          ].map((item) => (
            <button
              key={item.value}
              type="button"
              className={cn("svx-inventory-stock-mode", type === item.value && "is-active")}
              onClick={() => update("type", item.value)}
              disabled={saving}
            >
              <strong>{item.label}</strong>
              <span>{item.text}</span>
            </button>
          ))}
        </section>

        <div className="svx-inventory-stock-note">
          <AlertIcon />
          <span>{copy.note}</span>
        </div>

        <div className="svx-inventory-stock-form-grid">
          {type === "CORRECTION" ? (
            <Field label={copy.quantityLabel} required>
              <input
                type="number"
                min="0"
                value={form.newStockQty}
                onChange={(e) => update("newStockQty", e.target.value)}
                className="input-premium"
                placeholder={copy.quantityPlaceholder}
              />
            </Field>
          ) : (
            <Field label={copy.quantityLabel} required>
              <input
                type="number"
                min="1"
                value={form.quantity}
                onChange={(e) => update("quantity", e.target.value)}
                className="input-premium"
                placeholder={copy.quantityPlaceholder}
              />
            </Field>
          )}

          <div className="svx-inventory-stock-reason-field" ref={reasonRef}>
            <span id="svx-stock-reason-label" className="svx-inventory-stock-reason-label">Reason <span aria-hidden="true">*</span></span>
            <button
              type="button"
              className="svx-inventory-stock-reason-trigger"
              aria-labelledby="svx-stock-reason-label svx-stock-reason-value"
              aria-haspopup="listbox"
              aria-expanded={reasonOpen}
              aria-controls="svx-stock-reason-options"
              onClick={() => {
                const selected = reasonOptions.findIndex((option) => option.value === form.reason);
                setReasonIndex(Math.max(0, selected));
                setReasonOpen((value) => !value);
              }}
              onKeyDown={reasonKeyDown}
              disabled={saving}
            >
              <span id="svx-stock-reason-value">{reasonOptions.find((option) => option.value === form.reason)?.label || "Choose a reason"}</span>
              <span aria-hidden="true" className="svx-inventory-stock-reason-chevron">⌄</span>
            </button>
            {reasonOpen ? (
              <div id="svx-stock-reason-options" className="svx-inventory-stock-reason-options" role="listbox" aria-labelledby="svx-stock-reason-label">
                {reasonOptions.map((reason, index) => (
                  <button
                    key={reason.value}
                    type="button"
                    role="option"
                    aria-selected={form.reason === reason.value}
                    className={cn("svx-inventory-stock-reason-option", form.reason === reason.value && "is-selected", index === reasonIndex && "is-highlighted")}
                    onMouseEnter={() => setReasonIndex(index)}
                    onClick={() => { update("reason", reason.value); setReasonOpen(false); }}
                  >
                    <span>{reason.label}</span>
                    {form.reason === reason.value ? <span aria-hidden="true">✓</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <Field label="Additional details (optional)" className={type === "LOSS" ? "" : "sm:col-span-2"}>
            <textarea
              value={form.note}
              onChange={(e) => update("note", e.target.value)}
              className="svx-inventory-stock-textarea"
              placeholder="Example: Supplier delivery received or damaged item removed."
            />
          </Field>
        </div>

        <footer className="svx-inventory-stock-actions">
          <button
            type="button"
            onClick={onClose}
            className="svx-inventory-stock-cancel"
            disabled={saving}
          >
            Cancel
          </button>

          <AsyncButton
            type="submit"
            loading={saving}
            className="svx-inventory-button--primary"
          >
            Save stock update
          </AsyncButton>
        </footer>
      </form>
    </div>,
    document.body,
  );
}


export default function InventoryList() {
  const { formatMoney } = useTenantMoney();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const p03FiltersRef = useRef(null);

  // STORVEX_P04_C2
  const [showCostPrice, setShowCostPrice] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [showSellingPrice, setShowSellingPrice] = useState(true);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const [stockFilter, setStockFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [activeBranchId, setInventoryBranchId] = useState(
    () => getActiveBranchId() || "default",
  );
  const [activeBranchLabel, setActiveBranchLabel] = useState(
    () => activeBranchNameFromStorage(),
  );

  const [selectedProduct, setSelectedProduct] = useState(null);
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [stockForm, setStockForm] = useState(DEFAULT_STOCK_FORM);
  const [savingStock, setSavingStock] = useState(false);
  const [actionsMenu, setActionsMenu] = useState(null);

  const summaryQuery = useQuery({
    queryKey: [
      "inventory-summary",
      activeBranchId,
    ],
    queryFn: () =>
      inventoryApi.getInventorySummary(
        {},
        {
          branchId:
            activeBranchId === "default"
              ? undefined
              : activeBranchId,
        },
      ),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  // STORVEX_PRODUCTS_LOW_STOCK_INDEPENDENT_V2
  // Independent of the current search, filters and visible product-table pages.
  // Preview the first provider-filtered batch; do not imply a global severity ranking.
  const lowStockPreviewQuery = useQuery({
    queryKey: ["inventory-low-stock-preview", activeBranchId],
    queryFn: () => inventoryApi.getProducts(
      { lowStock: true, limit: 50 },
      { branchId: activeBranchId === "default" ? undefined : activeBranchId },
    ),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const productsQuery = useInfiniteQuery({
    queryKey: [
      "inventory-products",
      activeBranchId,
      query,
      categoryFilter,
      stockFilter,
      sort,
      pageSize,
    ],
    initialPageParam: null,
    queryFn: ({ pageParam }) =>
      inventoryApi.getProducts(
        {
          q: query,
          sort,
          category: categoryFilter,
          lowStock: stockFilter === "low",
          outOfStock: stockFilter === "out",
          inStock: stockFilter === "in",
          limit: pageSize,
          cursor: pageParam || undefined,
        },
        {
          branchId:
            activeBranchId === "default"
              ? undefined
              : activeBranchId,
        },
      ),
    getNextPageParam: (lastPage) =>
      lastPage?.nextCursor || undefined,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });


  // STORVEX_P04_NUMBERED_PAGINATION
  const loadedPages = productsQuery.data?.pages || [];
  const loadedPageCount = loadedPages.length;
  const visiblePageIndex = Math.min(
    pageIndex,
    Math.max(0, loadedPageCount - 1)
  );
  const visibleProducts =
    loadedPages[visiblePageIndex]?.products || [];

  useEffect(() => {
    setPageIndex(0);
  }, [activeBranchId, query, categoryFilter, stockFilter, sort, pageSize]);

  async function handleNextProductPage() {
    if (productsQuery.isFetchingNextPage) return;

    if (visiblePageIndex + 1 < loadedPageCount) {
      setPageIndex(visiblePageIndex + 1);
      return;
    }

    if (!productsQuery.hasNextPage) return;

    const result = await productsQuery.fetchNextPage();

    if (
      !result.isError &&
      (result.data?.pages?.length || 0) > loadedPageCount
    ) {
      setPageIndex(visiblePageIndex + 1);
    }
  }

  const summary =
    summaryQuery.data?.summary ||
    null;

  const products = useMemo(
    () =>
      (productsQuery.data?.pages || [])
        .flatMap((page) =>
          Array.isArray(page?.products)
            ? page.products
            : [],
        ),
    [productsQuery.data],
  );

  const nextCursor =
    productsQuery.hasNextPage
      ? productsQuery.data?.pages?.at(-1)
          ?.nextCursor || null
      : null;

  const loading =
    productsQuery.isPending;

  const loadingMore =
    productsQuery.isFetchingNextPage;

  const summaryLoading =
    summaryQuery.isPending;

  useEffect(() => {
    if (!summaryQuery.error) return;

    toast.error(
      summaryQuery.error?.message ||
        "Failed to load stock summary",
      {
        id: "inventory-summary-error",
      },
    );
  }, [summaryQuery.error]);

  useEffect(() => {
    if (!productsQuery.error) return;

    toast.error(
      productsQuery.error?.message ||
        "Failed to load products",
      {
        id: "inventory-products-error",
      },
    );
  }, [productsQuery.error]);

  useEffect(() => {
    function onBranchChanged() {
      setActiveBranchLabel(
        activeBranchNameFromStorage(),
      );

      setInventoryBranchId(
        getActiveBranchId() || "default",
      );
    }

    window.addEventListener(
      "storvex:branch-changed",
      onBranchChanged,
    );

    window.addEventListener(
      "storvex:workspace-refreshed",
      onBranchChanged,
    );

    return () => {
      window.removeEventListener(
        "storvex:branch-changed",
        onBranchChanged,
      );

      window.removeEventListener(
        "storvex:workspace-refreshed",
        onBranchChanged,
      );
    };
  }, []);

  useEffect(() => {
    if (!actionsMenu) return undefined;

    function closeActions(event) {
      if (event?.target?.closest?.("[data-inventory-actions-menu]")) return;
      setActionsMenu(null);
    }

    function onEscape(event) {
      if (event.key === "Escape") setActionsMenu(null);
    }

    document.addEventListener("click", closeActions);
    window.addEventListener("scroll", closeActions, true);
    window.addEventListener("resize", closeActions);
    window.addEventListener("keydown", onEscape);

    return () => {
      document.removeEventListener("click", closeActions);
      window.removeEventListener("scroll", closeActions, true);
      window.removeEventListener("resize", closeActions);
      window.removeEventListener("keydown", onEscape);
    };
  }, [actionsMenu]);

  useEffect(() => {
    if (!stockModalOpen) return undefined;

    function onEscape(event) {
      if (event.key === "Escape") setStockModalOpen(false);
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onEscape);
    };
  }, [stockModalOpen]);


  function openActionsMenu(event, product) {
    event.stopPropagation();

    if (!product?.id || typeof window === "undefined") return;

    const button = event.currentTarget;
    if (!button) return;

    const rect = button.getBoundingClientRect();
    const menuWidth = Math.min(304, window.innerWidth - 24);
    const menuHeight = 148;
    const gap = 10;
    const edge = 12;

    const hasRoomBelow = window.innerHeight - rect.bottom >= menuHeight + gap + edge;
    const top = hasRoomBelow
      ? Math.min(rect.bottom + gap, window.innerHeight - menuHeight - edge)
      : Math.max(edge, rect.top - menuHeight - gap);

    const preferredLeft = rect.right - menuWidth;
    const left = Math.min(
      Math.max(edge, preferredLeft),
      window.innerWidth - menuWidth - edge,
    );

    setActionsMenu((current) => {
      if (current?.productId === product.id) return null;

      return {
        productId: product.id,
        top,
        left,
        width: menuWidth,
        anchorTop: rect.top,
        anchorBottom: rect.bottom,
      };
    });
  }

  function openCreatePage() {
    navigate("/app/inventory/new");
  }

  function openDetailPage(product) {
    if (!product?.id) return;
    setActionsMenu(null);
    navigate(`/app/inventory/${product.id}`);
  }

  function openEditPage(product) {
    if (!product?.id) return;
    setActionsMenu(null);
    navigate(`/app/inventory/${product.id}/edit`);
  }

  function openStockModal(product) {
    setActionsMenu(null);
    setSelectedProduct(product);
    setStockForm({
      ...DEFAULT_STOCK_FORM,
      type: "RESTOCK",
      quantity: 1,
      newStockQty: branchStock(product),
      reason: defaultStockAdjustmentReason("RESTOCK"),
      note: "",
      acquisitionUnitCost: "",
      acquisitionEvidenceReference: "",
    });
    setStockModalOpen(true);
  }

  async function handleStockSubmit(event) {
    event.preventDefault();

    if (!selectedProduct?.id) return;

    const type = cleanString(stockForm.type).toUpperCase();
    const quantity = Number(stockForm.quantity);
    const newStockQty = Number(stockForm.newStockQty);
    const currentQty = branchStock(selectedProduct);
    const reason = cleanString(
      stockForm.reason,
    ).toUpperCase();

    if (!["RESTOCK", "LOSS"].includes(type)) {
      toast.error("Choose a stock movement type");
      return;
    }

    if (!reason) {
      toast.error(
        "Choose a reason for this stock update",
      );
      return;
    }

    if (
      reason === "OTHER" &&
      !cleanString(stockForm.note)
    ) {
      toast.error(
        "Explain the stock update when Other is selected",
      );
      return;
    }

    if (type === "CORRECTION") {
      if (!Number.isFinite(newStockQty) || newStockQty < 0) {
        toast.error("Enter the correct stock count");
        return;
      }
    } else if (!Number.isFinite(quantity) || quantity <= 0) {
      toast.error("Enter a valid quantity");
      return;
    }

    if (type === "LOSS" && quantity > currentQty) {
      toast.error("You cannot remove more stock than available");
      return;
    }

    setSavingStock(true);

    try {
      const payload =
        type === "CORRECTION"
          ? {
              type: "CORRECTION",
              newStockQty,
              reason: stockForm.reason,
              note: stockForm.note,
            }
          : {
              type,
              quantity,
              reason: stockForm.reason,
              note: stockForm.note,
            };

      await inventoryApi.adjustStock(selectedProduct.id, payload);
      toast.success("Stock updated");

      setActionsMenu(null);
      setStockModalOpen(false);

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: [
            "inventory-summary",
            activeBranchId,
          ],
        }),
        queryClient.invalidateQueries({
          queryKey: [
            "inventory-products",
            activeBranchId,
          ],
        }),
      ]);
    } catch (error) {
      toast.error(error?.message || "Failed to update stock");
    } finally {
      setSavingStock(false);
    }
  }

  function handleLoadMore() {
    if (
      !productsQuery.hasNextPage ||
      productsQuery.isFetchingNextPage
    ) {
      return;
    }

    productsQuery.fetchNextPage();
  }

  const canViewCosts =
    productsQuery.data?.pages?.[0]?.canViewCosts === true;

  const priceVisibilityIcon = (visible) =>
    visible ? <Eye size={15} /> : <EyeOff size={15} />;

  const visibleStats = useMemo(() => {
    const totalProducts = Number(summary?.totalActiveProducts || products.length || 0);
    const totalUnits = Number(summary?.totalStockUnits || 0);
    const lowStockCount = Number(summary?.lowStockCount || 0);
    const outOfStockCount = Number(summary?.outOfStockCount ?? 0);
    const stockValue = Number(summary?.stockSellValue || 0);

    return {
      totalProducts,
      totalUnits,
      lowStockCount,
      outOfStockCount,
      stockValue,
    };
  }, [products, summary]);

  const lowStockProducts = useMemo(() => {
    const rows = lowStockPreviewQuery.data?.products;
    if (!Array.isArray(rows)) return [];
    // Order the fetched preview by stock quantity, with stable name tie-breaking.
    return rows
      .filter((product) => productStatus(product).tone !== "good")
      .sort((left, right) =>
        productStock(left) - productStock(right) ||
        String(left.name || "").localeCompare(String(right.name || ""))
      )
      .slice(0, 5);
  }, [lowStockPreviewQuery.data]);


  const categories = useMemo(() => {
    const set = new Set();
    products.forEach((product) => {
      const value = cleanString(product.category);
      if (value) set.add(value);
    });
    return Array.from(set).sort();
  }, [products]);



  // STORVEX_P03_INTERACTION
  useEffect(() => {
    function onPointerDown(event) {
      const root = p03FiltersRef.current;
      if (root?.open && !root.contains(event.target) && !event.target.closest("[data-svx-p03-portal]")) {
        root.open = false;
      }
    }

    function onKeyDown(event) {
      if (event.key !== "Escape") return;
      const root = p03FiltersRef.current;
      if (!root?.open) return;

      // Let an open Category/Sort menu handle Escape first.
      if (document.querySelector("[data-svx-p03-portal]")) {
        return;
      }

      root.open = false;
      root.querySelector(".svx-p03-filter-trigger")?.focus();
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);



  return (
    <main className="svx-inventory-page">
      <section className="svx-inventory-shell">
        <header className="svx-inventory-header">
          <div>
            <h1 className="svx-inventory-title">Products &amp; Stock</h1>
            <p className="svx-inventory-subtitle">
              Manage products and inventory in one place
            </p>
          </div>

          <div className="svx-inventory-actions">
            <button type="button" onClick={openCreatePage} className="svx-inventory-button svx-inventory-button--primary" data-svx-add-product-color="true">
              <PlusIcon />
              Add product
            </button>
          </div>
        </header>

        {/* STORVEX_PRODUCTS_P01 */}
        <nav className="svx-p01-tabs" aria-label="Products and stock navigation">
          <span
            className="svx-p01-tab is-active"
            aria-current="page"
          >
            Products
          </span>
          <button
            type="button"
            className="svx-p01-tab"
            onClick={() => navigate("/app/inventory/stock-history")}
          >
            Stock Movements
          </button>
        </nav>

        {/* STORVEX_PRODUCTS_P02 */}
        <section
          className="svx-inventory-metric-grid svx-p02-summary"
          aria-label="Product and stock summary"
        >
          <MetricCard
            label="Total Products"
            value={
              summaryLoading || !summary
                ? "—"
                : formatNumber(visibleStats.totalProducts)
            }
            sub="Products in this branch"
            tone="blue"
            icon={<BoxIcon />}
          />

          <MetricCard
            label="Low Stock"
            value={
              summaryLoading || !summary
                ? "—"
                : formatNumber(visibleStats.lowStockCount)
            }
            sub="Products needing restock"
            tone="orange"
            icon={<AlertIcon />}
          />

          <MetricCard
            label="Out of Stock"
            value={
              summaryLoading || !summary
                ? "—"
                : formatNumber(visibleStats.outOfStockCount)
            }
            sub="Products with no stock"
            tone="red"
            icon={<AlertIcon />}
          />
        </section>

        {lowStockProducts.length > 0 ? (
          <section className="svx-inventory-dashboard-grid svx-inventory-dashboard-grid--focused">
            <article className="svx-inventory-panel svx-inventory-panel--alerts">
            <div className="svx-inventory-panel-header">
              <div className="svx-p06-alert-heading"><h2 className="svx-inventory-panel-title">Low Stock Alerts</h2><p>Products that may need restocking</p></div>
              <button type="button" onClick={() => setStockFilter("low")} className="svx-inventory-link-button">
                View all alerts ({formatNumber(visibleStats.lowStockCount)})
              </button>
            </div>

            <div className="svx-inventory-list">
              {lowStockProducts.length ? lowStockProducts.map((product) => {
                const qty = productStock(product);
                const tone = qty <= 0 ? "danger" : "warning";

                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => openDetailPage(product)}
                    className="svx-inventory-alert-row"
                  >
                    <ProductThumb product={product} />
                    <span className="min-w-0">
                      <span className="svx-inventory-product-name">{product.name}</span>
                      <span className="svx-inventory-product-meta">{categoryText(product)}</span>
                    </span>
                    <span className={tone === "danger" ? "svx-inventory-danger-text" : "svx-inventory-warning-text"}>
                      {formatNumber(qty)} left
                    </span>
                  </button>
                );
              }) : (
                <p className="svx-inventory-empty-line">No low stock items in this view.</p>
              )}
            </div>
            </article>
          </section>
        ) : null}

        {/* STORVEX_P03_SEPARATE_CONTROLS */}
        <section
          className="svx-p03-controls"
          aria-label="Search and filter products"
        >
          {/* STORVEX_P03_COMPLETE */}
          <div className="svx-inventory-toolbar svx-p03-toolbar">
            <div className="svx-inventory-search-wrap svx-p03-search">
              <SearchIcon />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="svx-inventory-filter svx-inventory-search"
                placeholder="Search products, SKU or barcode..."
                aria-label="Search products"
              />
            </div>

            <div className="svx-p03-statuses" aria-label="Stock status">
              {[
                ["all", "All"],
                ["in", "In Stock"],
                ["low", "Low Stock"],
                ["out", "Out of Stock"],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`svx-p03-chip ${stockFilter === value ? "is-active" : ""}`}
                  aria-pressed={stockFilter === value}
                  onClick={() => setStockFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>

            <details
              className="svx-p03-more"
              ref={p03FiltersRef}
              onToggle={(event) => {
                // STORVEX_P03_VIEWPORT_PANEL
                const root = event.currentTarget;
                const panel = root.querySelector(".svx-p03-filter-panel");
                if (!panel) return;

                if (!root.open) {
                  panel.removeAttribute("style");
                  return;
                }

                const rect = root.getBoundingClientRect();
                const vw = window.innerWidth;
                const vh = window.innerHeight;
                const width = Math.min(292, vw - 24);
                const left = Math.max(
                  12,
                  Math.min(rect.right - width, vw - width - 12)
                );

                const below = vh - rect.bottom - 12;
                const above = rect.top - 12;
                const openAbove = below < 320 && above > below;
                const available = Math.max(
                  100,
                  (openAbove ? above : below) - 8
                );

                Object.assign(panel.style, {
                  position: "fixed",
                  left: `${left}px`,
                  right: "auto",
                  top: openAbove ? "auto" : `${rect.bottom + 8}px`,
                  bottom: openAbove
                    ? `${vh - rect.top + 8}px`
                    : "auto",
                  width: `${width}px`,
                  maxHeight: "none",
                  height: "max-content",
                  overflowY: "visible",
                  zIndex: "1000",
                  margin: "0",
                });
              }}
            >
              <summary className="svx-p03-filter-trigger">
                <svg aria-hidden="true" viewBox="0 0 24 24"
                  width="18" height="18" fill="none"
                  stroke="currentColor" strokeWidth="1.8"
                  strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 7h16M4 17h16" />
                  <circle cx="9" cy="7" r="2.4" />
                  <circle cx="16" cy="17" r="2.4" />
                </svg>
                <span className="svx-p03-trigger-label">Filters</span>
                {(categoryFilter || sort !== "newest") && (
                  <span className="svx-p03-active-dot"
                    aria-hidden="true" />
                )}
                <svg className="svx-p03-chevron"
                  aria-hidden="true" viewBox="0 0 24 24"
                  width="15" height="15" fill="none"
                  stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </summary>

              <div className="svx-p03-filter-panel">
                {/* STORVEX_P03_PREMIUM_FINAL */}
                <div className="svx-p03-panel-head">
                  <strong>Filters</strong>
                  <span>Refine your product catalogue</span>
                </div>

                <PremiumFilterSelect
                  label="Category"
                  value={categoryFilter}
                  onChange={setCategoryFilter}
                  options={[
                    { value: "", label: "All Categories" },
                    ...categories.map((category) => ({
                      value: category,
                      label: CATEGORY_LABELS[category] || category,
                    })),
                  ]}
                />

                <PremiumFilterSelect
                  label="Sort by"
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: "newest", label: "Latest first" },
                    { value: "name", label: "Name A–Z" },
                    { value: "stock_low", label: "Lowest stock" },
                    { value: "stock_high", label: "Highest stock" },
                  ]}
                />

                <div className="svx-p03-panel-footer">
                  <span>
                    {categoryFilter || sort !== "newest"
                      ? "Additional filters applied"
                      : "Default filters"}
                  </span>
                  <button type="button"
                    className="svx-p03-clear"
                    disabled={!categoryFilter && sort === "newest"}
                    onClick={() => {
                      setCategoryFilter("");
                      setSort("newest");
                    }}>
                    Reset
                  </button>
                </div>
              </div>
            </details>
          </div>
        </section>

        <section className="svx-inventory-table-card">
          {loading ? (
            <div className="svx-p06-products-skeleton" role="status" aria-label="Loading products" aria-busy="true">
              {/* STORVEX_PRODUCTS_REFINEMENT_20261123_V1 */}
              {Array.from({ length: 5 }, (_, index) => (
                <div className="svx-p06-products-skeleton-row" key={index} aria-hidden="true">
                  <SkeletonLine className="svx-p06-products-skeleton-photo" />
                  <div className="svx-p06-products-skeleton-copy">
                    <SkeletonLine className="svx-p06-products-skeleton-title" />
                    <SkeletonLine className="svx-p06-products-skeleton-meta" />
                  </div>
                  <SkeletonLine className="svx-p06-products-skeleton-stock" />
                </div>
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="svx-inventory-empty">
              <div>
                <div className="svx-inventory-empty-icon">
                  <BoxIcon />
                </div>
                <h3>No products found</h3>
                <p>Add your first product, or change the search and filters.</p>
                <button
                  type="button"
                  onClick={openCreatePage}
                  className="svx-inventory-button svx-inventory-button--primary"
                 data-svx-add-product-color="true">
                  <PlusIcon />
                  Add Product
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* STORVEX_P04_PREMIUM_MOBILE_CARDS */}
              <div
                className="svx-p04-mobile-privacy"
                aria-label="Product price visibility"
              >
                <button
                  type="button"
                  disabled={!canViewCosts}
                  aria-pressed={canViewCosts && showCostPrice}
                  onClick={() => setShowCostPrice(v => !v)}
                >
                  {priceVisibilityIcon(canViewCosts && showCostPrice)}
                  <span>
                    {canViewCosts
                      ? showCostPrice ? "Hide costs" : "Show costs"
                      : "Costs restricted"}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={showSellingPrice}
                  onClick={() => setShowSellingPrice(v => !v)}
                >
                  {priceVisibilityIcon(showSellingPrice)}
                  <span>
                    {showSellingPrice
                      ? "Hide selling prices"
                      : "Show selling prices"}
                  </span>
                </button>
              </div>
              {/* STORVEX_P04_DEDICATED_MOBILE_CARDS */}
              <div className="svx-p04-reference-cards">
                {visibleProducts.map((product) => {
                  const qty = productStock(product);
                  const status = productStatus(product);
                  const costPresent =
                    product.costPrice != null && product.costPrice !== "";
                  const cost = Number(product.costPrice);
                  const selling = Number(product.sellPrice);
                  const validPrices =
                    canViewCosts && costPresent &&
                    Number.isFinite(cost) && cost >= 0 &&
                    Number.isFinite(selling) && selling > 0;
                  const unitProfit = validPrices ? selling - cost : null;
                  const margin = validPrices
                    ? (unitProfit / selling) * 100 : null;

                  return (
                    <article className="svx-p04-reference-card" key={product.id}>
                      <button
                        type="button"
                        className="svx-p04-reference-image"
                        onClick={() => openDetailPage(product)}
                        aria-label={`View ${product.name}`}
                      >
                        <ProductThumb product={product} />
                      </button>

                      <div className="svx-p04-reference-identity">
                        <button
                          type="button"
                          className="svx-p04-reference-title"
                          onClick={() => openDetailPage(product)}
                        >
                          <strong>{product.name}</strong>
                          <span>{categoryText(product)}</span>
                        </button>
                        <button
                          type="button"
                          className="svx-p04-reference-chevron"
                          aria-label={`View details for ${product.name}`}
                          onClick={() => openDetailPage(product)}
                        >
                          <span aria-hidden="true">›</span>
                        </button>
                      </div>

                      <div className="svx-p04-reference-field svx-p04-reference-cost">
                        <span>Cost price</span>
                        <strong>
                          {!canViewCosts ? "Restricted"
                            : !showCostPrice ? "••••••"
                            : costPresent && Number.isFinite(cost)
                              ? formatMoney(cost) : "—"}
                        </strong>
                      </div>

                      <div className="svx-p04-reference-field svx-p04-reference-selling">
                        <span>Selling price</span>
                        <strong>
                          {showSellingPrice
                            ? formatMoney(product.sellPrice) : "••••••"}
                        </strong>
                      </div>

                      <div className="svx-p04-reference-stock">
                        <span className={cn(
                          "svx-p04-stock-badge",
                          qty <= 0 ? "is-out"
                            : status.tone === "warning"
                              ? "is-low" : "is-in"
                        )}>
                          {qty <= 0 ? "Out of stock"
                            : status.tone === "warning"
                              ? `Low stock (${formatNumber(qty)})`
                              : `In stock (${formatNumber(qty)})`}
                        </span>
                      </div>

                      <div className="svx-p04-reference-profit">
                        <span>Est. profit / unit</span>
                        {!canViewCosts ? <strong>Restricted</strong>
                          : !showCostPrice || !showSellingPrice
                            ? <strong>••••••</strong>
                            : validPrices ? (
                              <div className="svx-p04-reference-profit-values">
                                <strong>{formatMoney(unitProfit)}</strong>
                                <span>{margin.toFixed(1)}%</span>
                              </div>
                            ) : <strong>—</strong>}
                      </div>

                      <div className="svx-p04-reference-actions">
                        {qty <= 0 ? (
                          <button
                            type="button"
                            className="svx-p04-reference-restock"
                            onClick={() => openStockModal(product)}
                          >
                            <StockIcon />
                            Restock
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="svx-p04-reference-edit"
                            onClick={() => openEditPage(product)}
                          >
                            <EditIcon />
                            Edit product
                          </button>
                        )}
                        <button
                          type="button"
                          className="svx-p04-reference-more"
                          aria-label={`More actions for ${product.name}`}
                          aria-expanded={actionsMenu?.productId === product.id}
                          onClick={(event) => openActionsMenu(event, product)}
                        >
                          <MoreIcon />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              <div className="svx-inventory-table-scroll">
                <table className="svx-inventory-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Category</th>
                      <th>
                        <span className="svx-p04-heading">
                          Cost Price
                          <button
                            type="button"
                            className="svx-p04-eye"
                            disabled={!canViewCosts}
                            title={canViewCosts
                              ? "Toggle cost price visibility"
                              : "Cost price access is restricted"}
                            aria-label={canViewCosts
                              ? showCostPrice
                                ? "Hide cost prices"
                                : "Show cost prices"
                              : "Cost price access is restricted"}
                            aria-pressed={canViewCosts && showCostPrice}
                            onClick={() => {
                              if (canViewCosts) {
                                setShowCostPrice(v => !v);
                              }
                            }}
                          >
                            {priceVisibilityIcon(
                              canViewCosts && showCostPrice
                            )}
                          </button>
                        </span>
                      </th>
                      <th>
                        <span className="svx-p04-heading">
                          Selling Price
                          <button type="button" className="svx-p04-eye"
                            aria-label={showSellingPrice ? "Hide selling prices" : "Show selling prices"}
                            aria-pressed={showSellingPrice}
                            onClick={() => setShowSellingPrice(v => !v)}>
                            {priceVisibilityIcon(showSellingPrice)}
                          </button>
                        </span>
                      </th>
                      <th>Stock</th>
                      <th>Est. Gross Profit</th>
                      <th>Actions</th>
                    </tr>
                  </thead>

                  <tbody>
                    {visibleProducts.map((product) => {
                      const qty = productStock(product);
                      const status = productStatus(product);
                      const costPresent =
                        product.costPrice != null && product.costPrice !== "";
                      const cost = Number(product.costPrice);
                      const selling = Number(product.sellPrice);
                      const validPrices =
                        canViewCosts && costPresent &&
                        Number.isFinite(cost) && cost >= 0 &&
                        Number.isFinite(selling) && selling > 0;
                      const unitProfit = validPrices ? selling - cost : null;
                      const margin = validPrices
                        ? (unitProfit / selling) * 100 : null;

                      return (
                        <tr
                          key={product.id}
                          className="svx-inventory-clickable-row"
                          onClick={() => openDetailPage(product)}
                        >
                          <td>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openDetailPage(product);
                              }}
                              className="svx-inventory-product-cell"
                            >
                              <ProductThumb product={product} />
                              <span className="min-w-0">
                                <strong>{product.name}</strong>
                                
                                <span className="svx-p04-mobile-category">{categoryText(product)}</span>
                              </span>
                            </button>
                          </td>
                          <td>
                            <span className="svx-p04-category">
                              {categoryText(product)}
                            </span>
                          </td>

                          <td className="svx-p04-money">
                            <span className="svx-p04-mobile-field-label">Cost price</span>
                            {!canViewCosts ? "Restricted"
                              : !showCostPrice ? "••••••"
                              : costPresent && Number.isFinite(cost)
                                ? formatMoney(cost) : "—"}
                          </td>
                          <td className="svx-p04-money">
                            <span className="svx-p04-mobile-field-label">Selling price</span>
                            {showSellingPrice
                              ? formatMoney(product.sellPrice) : "••••••"}
                          </td>
                          <td>
                            <span
                              className={cn(
                                "svx-p04-stock-badge",
                                qty <= 0
                                  ? "is-out"
                                  : status.tone === "warning"
                                    ? "is-low"
                                    : "is-in"
                              )}
                            >
                              {qty <= 0
                                ? "Out of stock"
                                : status.tone === "warning"
                                  ? `Low stock (${formatNumber(qty)})`
                                  : `In stock (${formatNumber(qty)})`}
                            </span>
                          </td>
                          <td className="svx-p04-profit">
                            <span className="svx-p04-mobile-field-label">
                              Est. profit / unit
                            </span>
                            {!canViewCosts ? "Restricted"
                              : !showCostPrice || !showSellingPrice ? "••••••"
                              : validPrices ? (
                                <span className="svx-p04-profit-values">
                                  <strong>{formatMoney(unitProfit)}</strong>
                                  <small>{margin.toFixed(1)}% margin / unit</small>
                                  <span className="svx-p04-mobile-margin-badge">
                                    {margin.toFixed(1)}%
                                  </span>
                                </span>
                              ) : "—"}
                          </td>
                          <td>
                            <div
                              className="svx-inventory-row-actions"
                              data-inventory-actions-menu
                              onClick={(event) => event.stopPropagation()}
                            >
                              {/* STORVEX_PRODUCTS_P04_A */}
                              <button
                                type="button"
                                className="svx-p04-row-action"
                                onClick={() => openEditPage(product)}
                                aria-label={`Edit ${product.name}`}
                              >
                                <EditIcon />
                                <span>Edit</span>
                              </button>
                              {qty <= 0 && (
                                <button
                                  type="button"
                                  className="svx-p04-row-action is-restock"
                                  onClick={() => openStockModal(product)}
                                  aria-label={`Restock ${product.name}`}
                                >
                                  <StockIcon />
                                  <span>Restock</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={(event) => openActionsMenu(event, product)}
                                className="svx-inventory-icon-button svx-inventory-icon-button--menu"
                                title="Product actions"
                                aria-label={`Open actions for ${product.name}`}
                                aria-expanded={actionsMenu?.productId === product.id}
                              >
                                <MoreIcon />
                              </button>

                              {actionsMenu?.productId === product.id && typeof document !== "undefined"
                                ? createPortal(
                                    <div
                                      className="svx-inventory-actions-menu svx-p04-actions-compact"
                                       ref={(node) => {
                                         // STORVEX_P04_POPUP_DIRECTION
                                         if (!node || !actionsMenu) return;

                                         const gap = 6;
                                         const edge = 8;
                                         const below = Math.max(
                                           0,
                                           window.innerHeight -
                                             actionsMenu.anchorBottom -
                                             gap - edge
                                         );
                                         const above = Math.max(
                                           0,
                                           actionsMenu.anchorTop - gap - edge
                                         );

                                         const needed = Math.min(
                                           node.scrollHeight,
                                           window.innerHeight - edge * 2
                                         );

                                         const openBelow =
                                           below >= needed ||
                                           (below >= above && above < needed);

                                         const available = openBelow ? below : above;
                                         const maxHeight = Math.max(
                                           0,
                                           Math.min(needed, available)
                                         );

                                         node.style.maxHeight = `${maxHeight}px`;

                                         const height = Math.min(
                                           node.scrollHeight,
                                           maxHeight
                                         );

                                         const top = openBelow
                                           ? actionsMenu.anchorBottom + gap
                                           : actionsMenu.anchorTop - gap - height;

                                         node.style.top = `${Math.max(
                                           edge,
                                           Math.min(
                                             top,
                                             window.innerHeight - height - edge
                                           )
                                         )}px`;
                                       }}
                                       role="menu"
                                      data-inventory-actions-menu
                                      style={{
                                        top: actionsMenu.top,
                                        left: actionsMenu.left,
                                        width: actionsMenu.width,
                                      }}
                                    >
                                      <button type="button" onClick={() => openDetailPage(product)} role="menuitem">
                                        <ViewIcon />
                                        <span>
                                          <strong>View product</strong>
                                          <small>Open full product details</small>
                                        </span>
                                      </button>

                                      <button type="button" onClick={() => openEditPage(product)} role="menuitem">
                                        <EditIcon />
                                        <span>
                                          <strong>Edit product</strong>
                                          <small>Change price, category, and images</small>
                                        </span>
                                      </button>

                                      <button type="button" onClick={() => openStockModal(product)} role="menuitem">
                                        <StockIcon />
                                        <span>
                                          <strong>Update stock</strong>
                                          <small>Restock, loss, or correction</small>
                                        </span>
                                      </button>
                                    </div>,
                                    document.body,
                                  )
                                : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>


<footer className="svx-inventory-footer">
  <div>
    Showing {formatNumber(
      visiblePageIndex * pageSize +
      (visibleProducts.length ? 1 : 0)
    )}–{formatNumber(
      visiblePageIndex * pageSize + visibleProducts.length
    )} {Number.isSafeInteger(
      productsQuery.data?.pages?.[0]?.count
    ) && productsQuery.data.pages[0].count >= 0
      ? `of ${formatNumber(productsQuery.data.pages[0].count)} `
      : ""}product{(
      Number.isSafeInteger(productsQuery.data?.pages?.[0]?.count)
        ? productsQuery.data.pages[0].count
        : visibleProducts.length
    ) === 1 ? "" : "s"}
    {activeBranchLabel
      ? ` in ${activeBranchLabel
          .split(/\s*[•·|]\s*/)
          .at(-1)
          .replace(/_/g, " ")}`
      : ""}
  </div>

  <nav
    className="svx-p04-pagination"
    aria-label="Products pagination"
  >
    {/* STORVEX_P04D_REFERENCE_FOOTER */}
    {/* STORVEX_P04D_CUSTOM_ROWS_PICKER */}
    <div className="svx-p04-rows-label">
      <span>Rows per page</span>
      <details
        className="svx-p04-size-picker"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            event.currentTarget.open = false;
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}
      >
        <summary aria-label={`Rows per page: ${pageSize}`}>
          <span>{pageSize}</span>
          <span className="svx-p04-size-chevron" aria-hidden="true" />
          <svg
            className="svx-p04-rows-arrow"
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <div className="svx-p04-size-menu">
          {[5, 10, 20, 50].map((size) => (
            <button
              key={size}
              type="button"
              className={pageSize === size ? "is-selected" : ""}
              aria-pressed={pageSize === size}
              onClick={(event) => {
                setPageIndex(0);
                setPageSize(size);
                event.currentTarget.closest("details").open = false;
              }}
            >
              <span>{size} rows</span>
              {pageSize === size && (
                <span aria-hidden="true">✓</span>
              )}
            </button>
          ))}
        </div>
      </details>
    </div>
    <button
      type="button"
      disabled={visiblePageIndex === 0}
      onClick={() => setPageIndex(v => Math.max(0, v - 1))}
    >
      <span aria-hidden="true">‹</span>
      <span className="sr-only">Previous page</span>
    </button>

    {loadedPages.map((_, index) => (
      <button
        type="button"
        key={index}
        className={index === visiblePageIndex ? "is-active" : ""}
        aria-label={`Page ${index + 1}`}
        aria-current={index === visiblePageIndex ? "page" : undefined}
        onClick={() => setPageIndex(index)}
      >
        {index + 1}
      </button>
    ))}

    <button
      type="button"
      disabled={
        loadingMore ||
        (
          visiblePageIndex + 1 >= loadedPageCount &&
          !productsQuery.hasNextPage
        )
      }
      onClick={handleNextProductPage}
    >
      <span aria-hidden="true">
        {loadingMore ? "…" : "›"}
      </span>
      <span className="sr-only">Next page</span>
    </button>
  </nav>
</footer>

            </>
          )}
        </section>

        {/* Business data privacy notice */}
        <div className="svx-p04-business-notice">
          <span aria-hidden="true" className="svx-p04-lock">🔒</span>
          <span>
            <strong>Business data</strong> — Cost price, profit and margin
            are private business information, visible only to
            authorised users.
          </span>
        </div>
      </section>

      <StockAdjustmentModal
        open={stockModalOpen}
        product={selectedProduct}
        form={stockForm}
        setForm={setStockForm}
        saving={savingStock}
        onClose={() => setStockModalOpen(false)}
        onSubmit={handleStockSubmit}
      />
    </main>
  );
}
