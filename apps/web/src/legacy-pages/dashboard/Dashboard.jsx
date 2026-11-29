import {
  Activity as SvxAuditIcon,
  Package as SvxProductIcon,
  ShoppingCart as SvxSaleIcon,
  Plus as SvxCreateIcon,
} from "lucide-react";
import { getSalesSummary } from "../../services/reportsApi";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  PackageCheck,
  RefreshCw,
  ShoppingBag,
  ShoppingCart,
  Wrench,
} from "lucide-react";

import {
  getActiveBranchId,
} from "../../services/apiClient";
import { getTenantDashboard } from "../../services/dashboardApi";
import { getProducts, getProductById } from "../../services/inventoryApi";
import {
  dashboardQueryKeys,
} from "../../lib/dashboardQueryKeys";
import { tenantMarketFromWorkspace } from "../../lib/tenantMarket";
import { formatTenantMoney } from "../../lib/tenantMoney";
import PageSkeleton from "../../components/ui/PageSkeleton";
import "./Dashboard.css";

const WORKSPACE_CACHE_KEY = "storvex_me_cache_v2";

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

function fmtDate(value) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function todayLabel() {
  return new Date().toLocaleDateString("en-US", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function greeting() {
  const hour = new Date().getHours();

  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";

  return "Good evening";
}

function firstWord(value) {
  return String(value || "").trim().split(/\s+/)[0] || "";
}

function safeList(value) {
  return Array.isArray(value) ? value : [];
}

function readCachedWorkspace() {
  try {
    const session = sessionStorage.getItem(WORKSPACE_CACHE_KEY);
    if (session) return JSON.parse(session);
  } catch {}

  try {
    const local = localStorage.getItem(WORKSPACE_CACHE_KEY);
    if (local) return JSON.parse(local);
  } catch {}

  return null;
}

function normalizeCategory(value) {
  const category = String(value || "").trim().toUpperCase().replace(/[-\s]+/g, "_");
  if (["ELECTRONICS", "ELECTRONICS_RETAIL", "PHONE_SHOP", "LAPTOP_SHOP", "ACCESSORIES_SHOP", "REPAIR_SHOP", "MIXED_ELECTRONICS"].includes(category)) return "ELECTRONICS";
  if (["HARDWARE", "QUINCAILLERIE"].includes(category)) return "HARDWARE";
  if (["HOME_KITCHEN", "HOME_AND_KITCHEN"].includes(category)) return "HOME_KITCHEN";
  if (category === "LIGHTING") return "LIGHTING";
  if (["SPARE_PARTS", "AUTO_PARTS"].includes(category)) return "SPARE_PARTS";
  return "GENERAL"; // Never guess electronics for missing or unknown category.
}

function categoryLabel(value) {
  return (
    {
      ELECTRONICS: "Electronics retail",
      ELECTRONICS_RETAIL: "Electronics retail",
      PHONE_SHOP: "Electronics retail",
      LAPTOP_SHOP: "Electronics retail",
      ACCESSORIES_SHOP: "Electronics retail",
      REPAIR_SHOP: "Electronics retail",
      MIXED_ELECTRONICS: "Electronics retail",
      HARDWARE: "Hardware / Quincaillerie",
      HOME_KITCHEN: "Home & kitchen",
      LIGHTING: "Lighting",
      SPARE_PARTS: "Spare parts",
    }[value] ||
    value ||
    "Retail store"
  );
}

function statusTone(value) {
  const text = String(value || "").toLowerCase();

  if (text.includes("active") || text.includes("paid") || text.includes("trial")) return "success";
  if (text.includes("expire") || text.includes("pending")) return "warning";
  if (text.includes("blocked") || text.includes("failed")) return "danger";

  return "neutral";
}

function Badge({ children, tone = "neutral" }) {
  return <span className={cx("svx-dashboard-badge", `is-${tone}`)}>{children}</span>;
}

function IconShell({ children, tone = "info" }) {
  return <span className={cx("svx-dashboard-icon", `is-${tone}`)}>{children}</span>;
}

function SectionTitle({ eyebrow, title, action }) {
  return (
    <div className="svx-dashboard-section-head">
      <div className="svx-dashboard-section-title">
        {eyebrow ? <p>{eyebrow}</p> : null}
        <h2>{title}</h2>
      </div>

      {action ? <div className="svx-dashboard-section-action">{action}</div> : null}
    </div>
  );
}

/* STORVEX_DASHBOARD_05M */
function MetricCard({ label, value, note, icon: Icon, tone = "info" }) {
  return (
    <article className={cx(
      "svx-owner-metric",
      "svx-dashboard-card",
      "svx-reveal-card",
      "svx-05m-metric",
      `is-${tone}`
    )}>
      <div className="svx-05m-metric-heading">
        <IconShell tone={tone}>
          <Icon size={23} strokeWidth={2} />
        </IconShell>
        <div className="svx-05m-metric-content">
          <p className="svx-owner-metric-label">{label}</p>
          <strong>{value}</strong>
          <span>{note}</span>
        </div>
      </div>
    </article>
  );
}

function CompactStat({ label, value, tone = "neutral" }) {
  return (
    <div className={cx("svx-compact-stat", `is-${tone}`)}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function pickPaymentAmount(source, keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== "") return Number(value || 0);
  }

  return null;
}

function RevenueChart({ weeklySales = [], formatMoney }) {
  const items =
    Array.isArray(weeklySales) &&
    weeklySales.length > 0
      ? weeklySales.slice(-7)
      : [
          "Mon",
          "Tue",
          "Wed",
          "Thu",
          "Fri",
          "Sat",
          "Sun",
        ].map((day) => ({
          label: day,
          amount: 0,
          salesCount: 0,
        }));

  const values = items.map((item) =>
    Math.max(
      0,
      Number(
        item?.amount ||
          item?.total ||
          item?.revenue ||
          0,
      ),
    ),
  );

  const maximum = Math.max(
    1,
    ...values,
  );

  const chartWidth = 720;
  const chartHeight = 250;
  const padding = {
    top: 22,
    right: 18,
    bottom: 42,
    left: 72,
  };

  const plotWidth =
    chartWidth -
    padding.left -
    padding.right;

  const plotHeight =
    chartHeight -
    padding.top -
    padding.bottom;

  const points = items.map(
    (item, index) => {
      const amount = values[index];

      const x =
        padding.left +
        (items.length === 1
          ? plotWidth / 2
          : (index /
              (items.length - 1)) *
            plotWidth);

      const y =
        padding.top +
        plotHeight -
        (amount / maximum) *
          plotHeight;

      return {
        day:
          item?.label ||
          item?.day ||
          "—",
        amount,
        salesCount: Number(
          item?.salesCount || 0,
        ),
        x,
        y,
      };
    },
  );

  const linePath = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${point.x.toFixed(
          2,
        )} ${point.y.toFixed(2)}`,
    )
    .join(" ");

  const baseline =
    padding.top + plotHeight;

  const areaPath = points.length
    ? [
        `M ${points[0].x.toFixed(
          2,
        )} ${baseline.toFixed(2)}`,
        ...points.map(
          (point) =>
            `L ${point.x.toFixed(
              2,
            )} ${point.y.toFixed(
              2,
            )}`,
        ),
        `L ${points[
          points.length - 1
        ].x.toFixed(
          2,
        )} ${baseline.toFixed(2)}`,
        "Z",
      ].join(" ")
    : "";

  const guideValues = [
    maximum,
    maximum * 0.75,
    maximum * 0.5,
    maximum * 0.25,
    0,
  ];

  const hasSales = values.some(
    (value) => value > 0,
  );

  function compactMoney(value) {
    const amount = Number(value || 0);

    if (amount >= 1_000_000_000) {
      return `${(
        amount / 1_000_000_000
      ).toFixed(1)}B`;
    }

    if (amount >= 1_000_000) {
      return `${(
        amount / 1_000_000
      ).toFixed(1)}M`;
    }

    if (amount >= 1_000) {
      return `${Math.round(
        amount / 1_000,
      )}K`;
    }

    return String(
      Math.round(amount),
    );
  }

  return (
    <div
      className={cx(
        "svx-sales-chart",
        "is-premium-trend",
        !hasSales && "is-empty",
      )}
      role="img"
      aria-label="Sales trend for the last seven days"
    >
      <div className="svx-sales-chart-frame">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <g className="svx-sales-chart-guides">
            {guideValues.map(
              (value, index) => {
                const y =
                  padding.top +
                  (index /
                    (guideValues.length -
                      1)) *
                    plotHeight;

                return (
                  <g
                    key={`${value}-${index}`}
                  >
                    <line
                      x1={padding.left}
                      y1={y}
                      x2={
                        chartWidth -
                        padding.right
                      }
                      y2={y}
                    />

                    <text
                      x={
                        padding.left -
                        14
                      }
                      y={y + 4}
                      textAnchor="end"
                    >
                      {compactMoney(
                        value,
                      )}
                    </text>
                  </g>
                );
              },
            )}
          </g>

          {areaPath ? (
            <path
              className="svx-sales-chart-area"
              d={areaPath}
            />
          ) : null}

          {linePath ? (
            <path
              className="svx-sales-chart-line"
              d={linePath}
            />
          ) : null}

          <g className="svx-sales-chart-points">
            {points.map((point) => (
              <g
                key={`${point.day}-${point.x}`}
                className="svx-sales-chart-point"
              >
                <circle
                  cx={point.x}
                  cy={point.y}
                  r="5"
                >
                  <title>
                    {`${point.day}: ${formatMoney(
                      point.amount,
                    )} · ${
                      point.salesCount
                    } sale${
                      point.salesCount ===
                      1
                        ? ""
                        : "s"
                    }`}
                  </title>
                </circle>

                <line
                  x1={point.x}
                  y1={baseline}
                  x2={point.x}
                  y2={baseline + 7}
                />

                <text
                  x={point.x}
                  y={chartHeight - 13}
                  textAnchor="middle"
                >
                  {point.day}
                </text>
              </g>
            ))}
          </g>
        </svg>

        {!hasSales ? (
          <div className="svx-sales-chart-empty">
            <strong>
              No sales recorded
            </strong>
            <span>
              The trend will appear after
              the first completed sale.
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* STORVEX_DASHBOARD_05I
   Try the saved product thumbnail and original image.
   No generated or substituted product photographs.
*/

/* STORVEX_DASHBOARD_05O_R
   Actual recorded sales only.
*/
function DashboardSalesBars({ weeklySales = [], formatMoney }) {
  const days = weeklySales.map((entry) => ({
    date: entry.date,
    label: entry.label || entry.date || "Day",
    amount: Math.max(
      0,
      Number(entry.amount ?? entry.total ?? entry.revenue ?? 0) || 0
    ),
  }));

  const maximum = Math.max(1, ...days.map((day) => day.amount));

  return (
    <div className="svx-05o-chart"
      role="img"
      aria-label="Daily sales over the last seven days">
      {days.map((day, index) => (
        <div
          className="svx-05o-day"
          key={day.date || index}
          title={`${day.label}: ${formatMoney(day.amount)}`}
        >
          <div className="svx-05o-bar-track">
            <span
              className="svx-05o-bar"
              style={{
                height: `${day.amount / maximum * 100}%`,
              }}
            />
          </div>
          <span className="svx-05o-day-label">{day.label}</span>
        </div>
      ))}
    </div>
  );
}


// SVX_05R2: chart labels use recorded sales only.
function SalesOverviewBars({days,period,formatMoney}) {
  const size=period===90?15:period===30?5:1;
  const groups=[];
  for(let i=0;i<days.length;i+=size){
    const items=days.slice(i,i+size);
    const date=items[0].date;
    groups.push({
      date,
      amount:items.reduce((n,x)=>n+Number(x.amount||0),0)
    });
  }
  const highest=Math.max(1,...groups.map(x=>x.amount));
  const unit=Math.pow(10,Math.max(0,Math.floor(Math.log10(highest))-1));
  const ceiling=Math.ceil(highest/unit)*unit;
  const compact=n=>new Intl.NumberFormat("en-US",{
    notation:"compact",maximumFractionDigits:1
  }).format(n);
  return <div className="svx-05r2-chart">
    <div className="svx-05r2-axis" aria-label="Sales value in RWF">
      <span>RWF {compact(ceiling)}</span>
      <span>{compact(ceiling*.75)}</span>
      <span>{compact(ceiling*.5)}</span>
      <span>{compact(ceiling*.25)}</span>
      <span>0</span>
    </div>
    <div className="svx-05r2-bars">
      {groups.map((g,i)=><div className="svx-05r2-column"
        key={g.date} title={`${g.date}: ${formatMoney(g.amount)}`}>
        <div className="svx-05r2-track">
          <span style={{height:`${g.amount/ceiling*100}%`}}/>
        </div>
        <small>{size===1
          ? new Date(`${g.date}T12:00:00Z`).toLocaleDateString(
              "en-US",{weekday:"short",timeZone:"UTC"})
          : g.date.slice(5)}</small>
      </div>)}
    </div>
  </div>;
}


/* STORVEX_ACTIVITY_05AB
   Visual classification only; existing audit data remains authoritative.
*/
function DashboardActivityRow({item,formatMoney}) {
  const description = [
    item?.title,
    item?.action,
    item?.type,
    item?.entityType,
    item?.description,
    item?.label,
  ].filter(value=>typeof value==="string").join(" ").toLowerCase();

  const kind = /payment|sale|checkout|order/.test(description)
    ? "sale"
    : /creat|add|new/.test(description)
      ? "create"
      : /product|stock|inventory|updat/.test(description)
        ? "product"
        : "other";

  const Icon = kind==="sale" ? SvxSaleIcon
    : kind==="create" ? SvxCreateIcon
    : kind==="product" ? SvxProductIcon
    : SvxAuditIcon;

  return (
    <div className={`svx-05ab-entry is-${kind}`}>
      <span className="svx-05ab-icon" aria-hidden="true">
        <Icon size={19} strokeWidth={2}/>
      </span>
      <div className="svx-05ab-entry-body">
        <ActivityRow item={item} formatMoney={formatMoney}/>
      </div>
    </div>
  );
}

function productImageSources(item) {
  const candidates = [];
  const add = (value) => {
    if (typeof value === "string" && value.trim()) {
      candidates.push(value.trim());
    }
  };
  const addImage = (value) => {
    if (typeof value === "string") {
      add(value);
      return;
    }
    if (!value || typeof value !== "object") return;
    add(value.thumbnailUrl);
    add(value.url);
    add(value.imageUrl);
    add(value.src);
  };

  add(item?.thumbnailUrl);
  add(item?.mainImageUrl);
  add(item?.primaryImageUrl);
  add(item?.imageUrl);
  add(item?.photoUrl);
  addImage(item?.image);

  if (Array.isArray(item?.images)) {
    item.images.forEach(addImage);
  }

  return [...new Set(candidates)];
}

function productAmount(item) {
  const value =
    item?.revenue ||
    item?.salesAmount ||
    item?.totalSales ||
    item?.amount ||
    item?.price ||
    item?.sellingPrice;

  return Number(value || 0);
}

function productSoldLabel(item, qty) {
  const sold = item?.soldCount ?? item?.unitsSold ?? item?.sold ?? item?.salesCount;

  if (sold !== undefined && sold !== null && Number(sold) > 0) {
    return `${Number(sold)} sold`;
  }

  if (qty <= 0) return "Out of stock";
  if (qty <= 2) return `${qty} left`;

  return `${qty} in stock`;
}

/* STORVEX_DASHBOARD_05D: real image fallback, no fabricated asset. */
function ProductRow({ item }) {
  const [imageIndex, setImageIndex] = useState(0);
  const qty = Number(
    item?.availableQty ??
      item?.qtyOnHand ??
      item?.stockQty ??
      item?.quantity ??
      0,
  );
  const imageSources = productImageSources(item);
  const imageSrc = imageSources[imageIndex] || "";

  return (
    <div className="svx-product-row">
      <div className="svx-product-row-main">
        <div className="svx-product-thumb">
          {imageSrc ? (
            <img
              src={imageSrc}
              alt={item?.name || "Product"}
              loading="lazy"
              onError={() => setImageIndex((index) => index + 1)}
            />
          ) : (
            <Boxes
              size={23}
              strokeWidth={1.6}
              aria-label="Product image unavailable"
            />
          )}
        </div>

        <div className="svx-product-copy">
          <p title={item?.name || "Product"}>{item?.name || "Product"}</p>
          <span>{[item?.category, item?.subcategory, item?.brand].filter(Boolean).join(" / ") || "Stock item"}</span>
        </div>
      </div>

      <div className="svx-product-watch-meta">
        <strong>
          {qty} {qty === 1 ? "item" : "items"}
        </strong>
        <span>{productSoldLabel(item, qty)}</span>
      </div>
    </div>
  );
}


/* STORVEX_DASHBOARD_BRANCH_STOCK_IMAGE_V1
 * Authenticated branch-aware product details supply signed original photos.
 * The dashboard preview never changes stock or reservations.
 */
function ProductTableRow({ item, activeBranchId }) {
  const [imageIndex, setImageIndex] = useState(0);
  const productId = item?.id;
  const { data: detail } = useQuery({
    queryKey: ["dashboard-stock-alert-product", activeBranchId, productId],
    queryFn: () => getProductById(productId, {
      ...(activeBranchId === "default" ? {} : { branchId: activeBranchId }),
    }),
    enabled: Boolean(productId),
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: true,
  });
  const hydrated = detail && detail.id === productId ? detail : null;
  const sources = productImageSources(hydrated || item);
  const src = sources[imageIndex] || "";
  const haveBranchQuantities = hydrated?.branchStockQty != null &&
    hydrated?.branchReservedQty != null;
  const onHand = haveBranchQuantities ? Number(hydrated.branchStockQty) : null;
  const reserved = haveBranchQuantities ? Number(hydrated.branchReservedQty) : null;
  const validBranchQuantities = haveBranchQuantities &&
    Number.isFinite(onHand) && Number.isFinite(reserved);
  const fallbackQty = Number(item?.availableQty ?? item?.qtyOnHand ??
    item?.stockQty ?? item?.quantity ?? 0);
  const qty = validBranchQuantities
    ? Math.max(0, onHand - reserved)
    : Math.max(0, Number.isFinite(fallbackQty) ? fallbackQty : 0);
  const thresholdValue = hydrated?.minStockLevel ?? item?.minStockLevel;
  const threshold = thresholdValue == null ? null : Number(thresholdValue);
  const low = qty > 0 && threshold != null &&
    Number.isFinite(threshold) && qty <= threshold;
  const overReserved = validBranchQuantities && reserved > onHand;
  const fullyReserved = validBranchQuantities && onHand > 0 &&
    reserved === onHand;
  const status = overReserved ? "Over-reserved" :
    fullyReserved ? "Fully reserved" :
    qty === 0 ? "Out of stock" : low ? "Low stock" : "In stock";
  const statusClass = overReserved ? "is-overreserved" :
    fullyReserved ? "is-reserved" :
    qty === 0 ? "is-out" : low ? "is-low" : "is-in";
  const reservationDetail = validBranchQuantities &&
    (overReserved || fullyReserved)
    ? `${onHand} on hand / ${reserved} reserved`
    : null;

  return (
    <tr>
      <td>
        <div className="svx-05k-product-identity">
          <div className="svx-product-thumb">
            {src ? (
              <img
                src={src}
                alt={item?.name || "Product"}
                loading="lazy"
                onError={() => setImageIndex(i => i + 1)}
                style={{ objectFit: "contain" }}
              />
            ) : (
              <Boxes size={22} aria-label="Image unavailable" />
            )}
          </div>
          <div>
            <strong title={item?.name || "Product"}>
              {item?.name || "Product"}
            </strong>
          </div>
        </div>
      </td>
      <td>
        <strong>{qty} available</strong>
        {reservationDetail && (
          <small className="svx-stock-alert-reservation-detail">
            {reservationDetail}
          </small>
        )}
      </td>
      <td>
        <span className={cx("svx-05k-stock-status", statusClass)}>
          {status}
        </span>
      </td>
    </tr>
  );
}


function activityLabel(item = {}) {
  const action = String(item?.action || "")
    .trim()
    .toUpperCase();

  const entity = String(
    item?.entity ||
      item?.type ||
      "",
  )
    .trim()
    .toUpperCase();

  const labels = {
    "PRODUCT:CREATED": "Product added",
    "PRODUCT:UPDATED": "Product details updated",
    "PRODUCT:PRODUCT_CREATED": "Product added",
    "PRODUCT:PRODUCT_UPDATED": "Product details updated",
    "PRODUCT:PRODUCT_DELETED": "Product removed",
    "PRODUCT:PRODUCT_ARCHIVED": "Product archived",
    "PRODUCT:DELETED": "Product removed",
    "PRODUCT:ARCHIVED": "Product archived",

    "SALE:CREATED": "Sale recorded",
    "SALE:UPDATED": "Sale updated",
    "SALE:CANCELLED": "Sale cancelled",
    "SALE:COMPLETED": "Sale completed",

    "EXPENSE:CREATED": "Expense recorded",
    "EXPENSE:UPDATED": "Expense updated",
    "EXPENSE:APPROVED": "Expense approved",
    "EXPENSE:REJECTED": "Expense rejected",

    "CUSTOMER:CREATED": "Customer added",
    "CUSTOMER:UPDATED": "Customer details updated",

    "SUPPLIER:CREATED": "Supplier added",
    "SUPPLIER:UPDATED": "Supplier details updated",

    "REPAIR:CREATED": "Repair received",
    "REPAIR:UPDATED": "Repair updated",
    "REPAIR:COMPLETED": "Repair completed",

    "STOCK:CREATED": "Stock added",
    "STOCK:UPDATED": "Stock updated",
    "STOCK:ADJUSTED": "Stock quantity adjusted",
  };

  const exactLabel =
    labels[`${entity}:${action}`];

  if (exactLabel) {
    return exactLabel;
  }

  const readableAction = action
    .replace(new RegExp(`^${entity}_`), "")
    .replaceAll("_", " ")
    .toLowerCase()
    .trim();

  if (!readableAction) {
    return "Business activity";
  }

  return (
    readableAction.charAt(0).toUpperCase() +
    readableAction.slice(1)
  );
}

function activityEntityLabel(item = {}) {
  const value = String(
    item?.entity ||
      item?.type ||
      "Record",
  )
    .replaceAll("_", " ")
    .toLowerCase()
    .trim();

  return (
    value.charAt(0).toUpperCase() +
    value.slice(1)
  );
}

function ActivityRow({ item, formatMoney }) {
  const amount = Number(
    item?.amount ||
      item?.total ||
      item?.value ||
      0,
  );

  const status =
    item?.status ||
    item?.paymentStatus ||
    "Done";

  return (
    <div className="svx-activity-row">
      <div className="svx-activity-main">
        <strong>{activityLabel(item)}</strong>
        <span>
          {[
            activityEntityLabel(item),
            fmtDate(item?.createdAt),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      <div className="svx-activity-meta">
        {amount > 0 ? (
          <strong>{formatMoney(amount)}</strong>
        ) : null}

        <Badge tone={statusTone(status)}>
          {status}
        </Badge>
      </div>
    </div>
  );
}

function EmptyState({ title, text }) {
  return (
    <div className="svx-empty-state">
      <p>{title}</p>
      <span>{text}</span>
    </div>
  );
}

function ActionCenterCard({ icon: Icon, title, text, tone = "info", to, action }) {
  const content = (
    <>
      <IconShell tone={tone}>
        <Icon size={20} strokeWidth={2.35} />
      </IconShell>

      <div className="svx-action-center-copy">
        <p>{title}</p>
        <span>{text}</span>
      </div>

      <span className="svx-05n-priority-end" aria-hidden="true">
        <span>→</span>
      </span>
    </>
  );

  if (to) {
    return (
      <Link to={to} className="svx-action-center-card">
        {content}
      </Link>
    );
  }

  return <article className="svx-action-center-card">{content}</article>;
}

function SubscriptionPanel({ subscription }) {
  const daysLeft = Number(subscription?.daysLeft ?? 0);
  const totalDays = Number(subscription?.totalDays ?? 0);
  const percent =
    daysLeft > 0 && totalDays > 0
      ? Math.max(0, Math.min(100, (daysLeft / totalDays) * 100))
      : subscription
        ? 100
        : 0;
  const tone = statusTone(subscription?.label || subscription?.status);

  return (
    <section className="svx-dashboard-card svx-dashboard-panel">
      <SectionTitle
        eyebrow="Access"
        title="Subscription"
        action={subscription ? <Badge tone={tone}>{subscription.label || "Active"}</Badge> : null}
      />

      {subscription ? (
        <div className="svx-subscription-box">
          <div className="svx-subscription-copy">
            <div>
              <p>{subscription.planKey || "Current plan"}</p>
              <span>
                {subscription.endDate
                  ? `Renews ${fmtDate(subscription.endDate)}`
                  : "Store access is active."}
              </span>
            </div>

            {subscription.endDate ? (
              <strong>{daysLeft > 0 ? `${daysLeft} days left` : "Renew now"}</strong>
            ) : null}
          </div>

          <div className="svx-subscription-progress" aria-hidden="true">
            <span
              className={cx(percent > 40 ? "is-success" : percent > 15 ? "is-warning" : "is-danger")}
              style={{ width: `${percent}%` }}
            />
          </div>

          <div className="svx-subscription-actions">
            <Link to="/app/billing">Open billing</Link>
            <Link to="/renew">Renew</Link>
          </div>
        </div>
      ) : (
        <EmptyState title="No subscription information" text="Billing details will appear here." />
      )}
    </section>
  );
}

function BusinessStatusPanel({ categoryPanel, category, listingPublished, listingMissingImages, subscription }) {
  const subscriptionLabel = subscription?.label || subscription?.status || "Not loaded";

  return (
    <section className="svx-dashboard-card svx-mobile-business-status svx-reveal-card">
      <SectionTitle eyebrow="Business status" title="More details" action={<Badge tone="neutral">Compact</Badge>} />

      <div className="svx-mobile-status-list">
        <div className="svx-mobile-status-row">
          <span>{categoryPanel.title}</span>
          <strong>{categoryLabel(category)}</strong>
        </div>

        <div className="svx-mobile-status-row">
          <span>Product listing</span>
          <strong>
            {listingPublished} live · {listingMissingImages} missing images
          </strong>
        </div>

        <div className="svx-mobile-status-row">
          <span>Subscription</span>
          <strong>{subscriptionLabel}</strong>
        </div>
      </div>

      <Link to="/app/reports" className="svx-mobile-status-link">
        View business details
      </Link>
    </section>
  );
}

/* STORVEX_DASHBOARD_05C: verified-data, category-specific owner priorities. */
function categoryFocus(category, data) {
  const { activeRepairs, missingImages, lowStock, outOfStock, published, products } = data;
  const stockAlerts = lowStock + outOfStock;
  const values = {
    // STORVEX_ELECTRONICS_05AE
    ELECTRONICS: {
      title: "Electronics operations",
      text: activeRepairs > 0
        ? `${activeRepairs} repair item${activeRepairs === 1 ? "" : "s"} need attention.`
        : missingImages > 0
          ? `${missingImages} product listing${missingImages === 1 ? "" : "s"} need images.`
          : "Electronics operations are clear.",
      stats: [["Open repairs", activeRepairs], ["Images missing", missingImages]],
      action: activeRepairs > 0 ? "Review repairs" : "Review product images",
      to: activeRepairs > 0 ? "/app/repairs" : "/app/inventory",
      secondary: "View inventory",
      secondaryTo: "/app/inventory",
    },
    HARDWARE: {
      title: "Hardware operations",
      text: "Keep construction materials and shop stock available. Prioritize replenishment and products that are running out.",
      stats: [["Low stock", lowStock], ["Out of stock", outOfStock], ["Products recorded", products]],
      action: "Reorder stock", to: "/app/products?restock=1", secondary: "View inventory", secondaryTo: "/app/inventory",
    },
    HOME_KITCHEN: {
      title: "Home & kitchen operations",
      text: "Check available household products and whether selected online listings have the images they need.",
      stats: [["Published", published], ["Images missing", missingImages], ["Stock alerts", stockAlerts]],
      action: "Review listings", to: "/app/inventory", secondary: "Sales reports", secondaryTo: "/app/reports",
    },
    LIGHTING: {
      title: "Lighting operations",
      text: "Prioritize lighting availability, replenishment and products customers can currently find online.",
      stats: [["Low stock", lowStock], ["Out of stock", outOfStock], ["Published", published]],
      action: "Review lighting stock", to: "/app/inventory", secondary: "Reorder", secondaryTo: "/app/products?restock=1",
    },
    SPARE_PARTS: {
      title: "Spare-parts operations",
      text: "Keep replacement parts available and quickly identify items that need restocking.",
      stats: [["Out of stock", outOfStock], ["Low stock", lowStock], ["Products recorded", products]],
      action: "Find parts in stock", to: "/app/inventory", secondary: "Reorder parts", secondaryTo: "/app/products?restock=1",
    },
    GENERAL: {
      title: "Retail operations",
      text: "Review sales, inventory and listing readiness. Your business category can be confirmed in Settings.",
      stats: [["Products recorded", products], ["Stock alerts", stockAlerts], ["Published", published]],
      action: "Open inventory", to: "/app/inventory", secondary: "Business settings", secondaryTo: "/app/settings",
    },
  };
  return values[category] || values.GENERAL;
}

export default function Dashboard() {
  const [workspace, setWorkspace] = useState(() => readCachedWorkspace());
  const [activeBranchId, setDashboardBranchId] = useState(
    () => getActiveBranchId() || "default",
  );
  // SVX_05R2
  const [salesDays,setSalesDays]=useState(7);
  const salesRange=useMemo(()=>{
    const now=new Date();
    const start=new Date(now.getFullYear(),now.getMonth(),
      now.getDate()-salesDays+1);
    const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    return {from:iso(start),to:iso(now)};
  },[salesDays]);
  const {data:salesReport,isPending:salesLoading,isError:salesError}=useQuery({
    queryKey:["owner-sales-overview",activeBranchId,salesRange.from,salesRange.to],
    queryFn:()=>getSalesSummary({
      ...salesRange,
      ...(activeBranchId==="default"?{}:{branchId:activeBranchId})
    }),
    staleTime:30000,
    retry:1
  });


  const {
    data: dashboard = null,
    error: dashboardError,
    isPending: dashboardPending,
    isFetching: dashboardFetching,
    refetch: refetchDashboard,
  } = useQuery({
    queryKey:
      dashboardQueryKeys.summary(
        activeBranchId,
      ),
    queryFn: () =>
      getTenantDashboard(
        {
          branchId:
            activeBranchId === "default"
              ? undefined
              : activeBranchId,
        },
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

  // STORVEX_DASHBOARD_CONDITIONAL_STOCK_ALERTS_V1: use existing branch-scoped dashboard low-stock records; no duplicate inventory preview request.

  useEffect(() => {
    function handleBranchChanged() {
      setDashboardBranchId(
        getActiveBranchId() || "default",
      );
    }

    window.addEventListener(
      "storvex:branch-changed",
      handleBranchChanged,
    );
    window.addEventListener(
      "storvex:workspace-refreshed",
      handleBranchChanged,
    );

    return () => {
      window.removeEventListener(
        "storvex:branch-changed",
        handleBranchChanged,
      );
      window.removeEventListener(
        "storvex:workspace-refreshed",
        handleBranchChanged,
      );
    };
  }, []);

  useEffect(() => {
    function applyWorkspace(value) {
      if (!value) return;

      setWorkspace(value);
    }

    function handleWorkspaceRefreshed(event) {
      const nextWorkspace =
        event?.detail?.workspace ||
        readCachedWorkspace();

      applyWorkspace(nextWorkspace);
    }

    function handleStorage(event) {
      if (
        event.key !== WORKSPACE_CACHE_KEY
      ) {
        return;
      }

      applyWorkspace(
        readCachedWorkspace(),
      );
    }

    applyWorkspace(
      readCachedWorkspace(),
    );

    window.addEventListener(
      "storvex:workspace-refreshed",
      handleWorkspaceRefreshed,
    );

    window.addEventListener(
      "storage",
      handleStorage,
    );

    return () => {
      window.removeEventListener(
        "storvex:workspace-refreshed",
        handleWorkspaceRefreshed,
      );

      window.removeEventListener(
        "storage",
        handleStorage,
      );
    };
  }, []);

  useEffect(() => {
    if (!dashboardError) return;

    console.error(
      "Dashboard load failed:",
      dashboardError,
    );

    toast.error("Failed to load dashboard", {
      id: "dashboard-load-error",
    });
  }, [dashboardError]);

  async function handleRefresh() {
    const result = await refetchDashboard();

    if (result.error) {
      return;
    }

    toast.success("Dashboard refreshed");
  }

  const loading = dashboardPending;
  const refreshing =
    dashboardFetching && !dashboardPending;

  const tenant = dashboard?.tenant || workspace?.tenant || workspace?.business || {};

  const tenantMarket = tenantMarketFromWorkspace({
    tenant,
  });

  const money = useMemo(
    () => (value) => formatTenantMoney(value, tenantMarket),
    [tenantMarket?.currencyCode],
  );

  const subscription = dashboard?.subscriptionSummary || null;
  const setupSummary = workspace?.setupChecklistSummary || null;
  const readiness = setupSummary?.summary || {};
  const missing = Array.isArray(readiness?.missingRequiredKeys) ? readiness.missingRequiredKeys : [];

  const tenantName = tenant?.name || workspace?.name || "Your store";
  const ownerName =
    workspace?.user?.name ||
    workspace?.owner?.name ||
    workspace?.membership?.user?.name ||
    workspace?.currentUser?.name ||
    localStorage.getItem("userName") ||
    "";
  const firstName =
    firstWord(ownerName) ||
    firstWord(tenantName);
  const businessCategory = tenant?.businessCategory || tenant?.category || tenant?.shopType || workspace?.tenant?.businessCategory || workspace?.tenant?.category || workspace?.business?.businessCategory || workspace?.business?.category || workspace?.businessCategory || workspace?.category;
  const normalizedCategory = normalizeCategory(businessCategory);
  const location = [tenant?.district, tenant?.sector].filter(Boolean).join(" · ");
  const readinessPercent = readiness?.readinessPercent ?? setupSummary?.readinessPercent ?? 0;

  const lowStock = safeList(dashboard?.lowStockProducts);
  const productsToWatch = [
    ...safeList(dashboard?.productsToWatch),
    ...safeList(dashboard?.topProducts),
    ...safeList(dashboard?.fastMovingProducts),
    ...lowStock,
    ...safeList(dashboard?.recentProducts),
  ]
    .filter((item, index, list) => {
      const key = item?.id || item?.sku || item?.name || index;
      return list.findIndex((entry, entryIndex) => (entry?.id || entry?.sku || entry?.name || entryIndex) === key) === index;
    })
    .slice(0, 5);
  const stockAlertProducts = lowStock
    .filter((item) => {
      const qty = Number(item?.availableQty ?? item?.qtyOnHand ?? item?.stockQty ?? item?.quantity);
      const threshold = Number(item?.minStockLevel);
      return Number.isFinite(qty) && qty >= 0 &&
        (qty === 0 || (Number.isFinite(threshold) && qty <= threshold));
    })
    .sort((left, right) =>
      Number(left?.availableQty ?? left?.stockQty ?? 0) -
      Number(right?.availableQty ?? right?.stockQty ?? 0))
    .slice(0, 3);
  const activity = safeList(dashboard?.recentAudit).slice(0, 4);
  const weeklySales = safeList(dashboard?.weeklySales);
  const weeklySalesTotal = weeklySales.reduce(
    (sum, item) => sum + Number(item?.amount || item?.total || item?.revenue || 0),
    0,
  );
  const weeklySalesCount = weeklySales.reduce(
    (sum, item) => sum + Number(item?.salesCount || 0),
    0,
  );

  const todaySales = Number(dashboard?.todaySales || 0);
  const monthlyRevenue = Number(dashboard?.monthlyRevenue || 0);
  const pendingDeals = Number(dashboard?.pendingDeals || 0);
  const activeRepairs = Number(dashboard?.activeRepairs || 0);
  const lowStockCount = Number(dashboard?.lowStockCount || lowStock.length || 0);
  const outOfStockCount = Number(dashboard?.outOfStockCount || 0);
  const productCount = Number(dashboard?.productCount || 0);

  const listing = dashboard?.listing || dashboard?.listingSummary || dashboard?.marketplace || dashboard?.marketplaceSummary || {};
  const listingPublished = Number(listing?.publishedCount || 0);
  const listingDrafts = Number(listing?.draftCount || 0);
  const listingMissingImages = Number(listing?.missingImagesCount || 0);

  const ownerToday = dashboard?.ownerToday || {};
  const ownerChecks = dashboard?.ownerChecks || {};
  const ownerPriority = dashboard?.ownerPriority || {};
  const ownerAttentionCount = Number(dashboard?.ownerAttentionCount || 0);

  const ownerTodaySales = Number(ownerToday?.sales ?? todaySales ?? 0);
  const ownerTodayMoneyReceived = Number(ownerToday?.moneyReceived ?? 0);
  const ownerTodayProfit = Number(ownerToday?.profitEstimate ?? 0);
  const ownerTodaySalesCount = Number(ownerToday?.salesCount ?? 0);

  const customersOweMe = ownerChecks?.customersOweMe || { total: 0, count: 0 };
  const overdueCustomerMoney = ownerChecks?.overdueCustomerMoney || { total: 0, count: 0 };
  const ownerStockToReview = ownerChecks?.stockToReview || { count: lowStockCount + outOfStockCount, products: [] };

  const paymentSummary = dashboard?.paymentSummary || dashboard?.paymentsToday || dashboard?.payments || {};
  const paymentMethods = [
    ["Cash", pickPaymentAmount(paymentSummary, ["cash", "cashAmount", "cashTotal"])],
    ["MoMo", pickPaymentAmount(paymentSummary, ["momo", "mobileMoney", "mobileMoneyAmount", "momoTotal"])],
    ["Bank", pickPaymentAmount(paymentSummary, ["bank", "bankTransfer", "bankAmount", "bankTotal"])],
    ["Card", pickPaymentAmount(paymentSummary, ["card", "cardAmount", "cardTotal"])],
  ];
  const hasPaymentBreakdown = paymentMethods.some(([, value]) => value !== null);

  const focusItems = useMemo(() => {
    const items = [];

    if (lowStockCount > 0 || outOfStockCount > 0) {
      items.push({
        icon: AlertTriangle,
        tone: outOfStockCount > 0 ? "danger" : "warning",
        title: "Stock needs review",
        text:
          outOfStockCount > 0
            ? `${outOfStockCount} product${outOfStockCount === 1 ? "" : "s"} out of stock. Hide unavailable public listings.`
            : `${lowStockCount} product${lowStockCount === 1 ? "" : "s"} running low.`,
        action: "Open stock",
        to: "/app/inventory",
      });
    }

    if (listingMissingImages > 0) {
      items.push({
        icon: PackageCheck,
        tone: "warning",
        title: "Products need images",
        text: `${listingMissingImages} listed product${listingMissingImages === 1 ? "" : "s"} missing images.`,
        action: "Add images",
        to: "/app/inventory",
      });
    }

    if (pendingDeals > 0) {
      items.push({
        icon: ClipboardList,
        tone: "warning",
        title: "Pending sales",
        text: `${pendingDeals} sale${pendingDeals === 1 ? "" : "s"} still need follow-up.`,
        action: "Review sales",
        to: "/app/sales",
      });
    }

    if (activeRepairs > 0) {
      items.push({
        icon: Wrench,
        tone: "info",
        title: "Open repairs",
        text: `${activeRepairs} repair item${activeRepairs === 1 ? "" : "s"} currently in service.`,
        action: "Open repairs",
        to: "/app/repairs",
      });
    }

    if (subscription && Number(subscription?.daysLeft || 0) > 0 && Number(subscription?.daysLeft || 0) <= 15) {
      items.push({
        icon: CreditCard,
        tone: "warning",
        title: "Renewal is close",
        text: `${subscription.daysLeft} day${subscription.daysLeft === 1 ? "" : "s"} left before renewal.`,
        action: "Billing",
        to: "/app/billing",
      });
    }

    if (!productCount) {
      items.push({
        icon: Boxes,
        tone: "info",
        title: "Add products",
        text: "Create stock first so sales, reports, and listing visibility become useful.",
        action: "Inventory",
        to: "/app/inventory",
      });
    }

    if (listingPublished <= 0 && productCount > 0) {
      items.push({
        icon: ShoppingCart,
        tone: "info",
        title: "Choose products to show online",
        text: "Your products are still private. Publish only the ones customers should see.",
        action: "Choose products",
        to: "/app/inventory",
      });
    }

    if (missing.length > 0) {
      items.push({
        icon: ClipboardList,
        tone: "warning",
        title: "Finish business setup",
        text: `${missing.length} item${missing.length === 1 ? "" : "s"} still need your attention before everything is ready.`,
        action: "Continue setup",
        to: "/app/settings",
      });
    }

    if (!items.length) {
      items.push({
        icon: CheckCircle2,
        tone: "success",
        title: "No urgent action",
        text: "Sales, stock, listing, and access look calm for now.",
        action: null,
        to: null,
      });
    }

    return items.slice(0, 4);
  }, [
    activeRepairs,
    lowStockCount,
    listingMissingImages,
    outOfStockCount,
    pendingDeals,
    productCount,
    subscription,
    listingPublished,
    missing,
  ]);

  const categoryPanel = categoryFocus(normalizedCategory, {
    activeRepairs,
    missingImages: listingMissingImages,
    lowStock: lowStockCount,
    outOfStock: outOfStockCount,
    published: listingPublished,
    products: productCount,
  });

  const metrics = useMemo(
    () => [
      {
        label: "Sales today",
        value: money(ownerTodaySales),
        note: ownerTodaySalesCount > 0 ? `${ownerTodaySalesCount} completed sale${ownerTodaySalesCount === 1 ? "" : "s"}` : "No sales yet today",
        icon: BarChart3,
        tone: "info",
      },
      {
        label: "Money received",
        value: money(ownerTodayMoneyReceived),
        note: ownerTodayMoneyReceived > 0 ? "Payments received today" : "No payments yet today",
        icon: CreditCard,
        tone: "success",
      },
      {
        label: "Profit estimate",
        value: money(ownerTodayProfit),
        note: "After costs and expenses",
        icon: BarChart3,
        tone: ownerTodayProfit < 0 ? "danger" : "money",
      },
      {
        label: "Owner attention",
        value: String(ownerAttentionCount || Number(ownerStockToReview?.count || 0)),
        note: ownerPriority?.title || "No urgent owner action",
        icon: AlertTriangle,
        tone: ownerPriority?.tone === "danger" ? "danger" : ownerAttentionCount > 0 ? "warning" : "success",
      },
    ],
    [
      ownerAttentionCount,
      ownerPriority,
      ownerStockToReview,
      ownerTodayMoneyReceived,
      ownerTodayProfit,
      ownerTodaySales,
      ownerTodaySalesCount,
      money,
    ],
  );


  // STORVEX_OWNER_05XR
  // Actual priority items, excluding the no-action placeholder.
  // STORVEX_DASHBOARD_STOCK_DEDUP_POLISH_V1: stock is already shown in the dedicated alert card.
  const actionableOwnerPriorities = focusItems.filter(
    (item) => item && item.title !== "No urgent action" &&
      !(stockAlertProducts.length > 0 && item.title === "Stock needs review")
  );
  const ownerPriorityCount = actionableOwnerPriorities.length;


  if (loading && !workspace && !dashboard) {
    return <PageSkeleton variant="dashboard" />;
  }

  return (
    <div className="svx-owner-dashboard">
      <header className="svx-owner-dashboard-hero svx-reveal-card svx-05n-welcome">
        <div className="svx-owner-hero-copy">
          <span className="svx-05m-welcome">WELCOME BACK</span>
          <div className="svx-05m-business-heading">
            <h1>{tenantName}</h1>
            <span className="svx-05m-industry-badge">
              {categoryLabel(businessCategory)}
            </span>
          </div>
          <p>
            {ownerPriority?.text
              ? `Here's what's happening in your business. ${ownerPriority.text}`
              : "Here's what's happening in your business today."}
          </p>
        </div>

        <div className="svx-owner-hero-actions">
          <div className="svx-dashboard-date-chip" aria-label="Dashboard date">
            <CalendarDays size={18} strokeWidth={2.2} />
            <span>{todayLabel()}</span>
          </div>

          <button type="button" className="svx-dashboard-secondary-button" onClick={handleRefresh} disabled={refreshing}>
            <RefreshCw size={16} strokeWidth={2.35} />
            <span>{refreshing ? "Refreshing" : "Refresh"}</span>
          </button>

          <Link to="/app/pos" className="svx-dashboard-primary-button">
            <ShoppingBag size={16} strokeWidth={2.35} />
            <span>New sale</span>
          </Link>
        </div>
      </header>

      <section className="svx-owner-metric-grid svx-05n-metrics" aria-label="Owner summary">
        {metrics.map((item) => (
          <MetricCard key={item.label} {...item} />
        ))}
      </section>


      {/* STORVEX_DASHBOARD_05K */}
      <div className="svx-05k-board svx-05n-board">
        <div className="svx-05k-board-left">

{/* SVX_05R2 / Sales Overview only */}
<section className="svx-dashboard-card svx-sales-panel svx-reveal-card svx-05p-sales svx-05r2">
  <div className="svx-05p-sales-header">
    <h2>Sales Overview</h2>
    <div className="svx-05r2-switch" aria-label="Sales reporting period">
      {[7,30,90].map(days=>(
        <button type="button" key={days}
          aria-pressed={salesDays===days}
          onClick={()=>setSalesDays(days)}
          className={salesDays===days?"selected":""}>{days}D</button>
      ))}
    </div>
  </div>
  {salesLoading ? (
    <p role="status" className="svx-05r2-notice">Loading sales…</p>
  ) : salesError || !salesReport ||
      !Array.isArray(salesReport.dailySales) ? (
    <p role="alert" className="svx-05r2-notice">
      Sales report unavailable. Check your Reports access.
    </p>
  ) : (
    <div className="svx-05p-sales-layout">
      <div className="svx-05p-sales-summary">
        <span className="svx-05p-summary-label">
          TOTAL SALES / {salesDays} DAYS
        </span>
        <strong>{money(salesReport.salesTotal)}</strong>
        <span className="svx-05p-sales-count">
          {Number(salesReport.salesCount||0)} completed sales
        </span>
        <p className="svx-05r2-comparison">
          {Number(salesReport.previousSalesTotal)>0
            ? `${((Number(salesReport.salesTotal||0)-
                 Number(salesReport.previousSalesTotal))/
                 Number(salesReport.previousSalesTotal)*100)
                 .toFixed(1)}% vs preceding {salesDays} days`
            : "No previous-period comparison available"}
        </p>
        <p>Today: {money(ownerTodaySales)}</p>
        <p>Received today: {money(ownerTodayMoneyReceived)}</p>
      </div>
      <div className="svx-05p-sales-visual">
        {salesReport.dailySales.some(d=>Number(d.amount)>0)
          ? <SalesOverviewBars days={salesReport.dailySales}
              period={salesDays} formatMoney={money}/>
          : <div className="svx-05p-empty-chart">
              <BarChart3 size={25}/>
              <strong>No completed sales in this period</strong>
              <p>Recorded sales will appear here.</p>
            </div>}
      </div>
    </div>
  )}
</section>
{(lowStockCount > 0 || outOfStockCount > 0) && stockAlertProducts.length > 0 && (
<section className="svx-dashboard-card svx-products-panel svx-reveal-card svx-05aar" aria-label="Stock needs attention">
  <SectionTitle
    title="Stock Needs Attention"
    action={<Link to="/app/inventory" className="svx-text-link">View all</Link>}
  />
  <p className="svx-stock-alert-caption">Products running low or out of stock</p>
  <div className="svx-05k-product-scroll" role="region" aria-label="Products needing restocking" tabIndex={0}>
    <table className="svx-05k-product-table" aria-label="Stock needs attention">
      <thead><tr><th scope="col">Product</th><th scope="col">Remaining</th><th scope="col">Status</th></tr></thead>
      <tbody>
        {stockAlertProducts.map((item, index) => (
          <ProductTableRow key={item.id || item.sku || item.name || index} item={item} activeBranchId={activeBranchId} />
        ))}
      </tbody>
    </table>
  </div>
</section>
)}
        </div>
        <div className="svx-05k-board-right">
<section className="svx-dashboard-card svx-action-center svx-reveal-card svx-05xr-priorities">
        <SectionTitle
          eyebrow="Owner priorities"
          title="Owner Priorities"
          action={<Badge tone={focusItems[0]?.title === "No urgent action" ? "success" : "warning"}>{ownerPriorityCount === 0 ? "All clear" : `${ownerPriorityCount} to review`}</Badge>}
        />
        <div className="svx-action-center-grid">
          {ownerPriorityCount === 0 ? (
            <div className="svx-05xr-empty" role="status">
              <span aria-hidden="true">✓</span>
              <div>
                <strong>All caught up</strong>
                <p>No owner priorities need attention right now.</p>
              </div>
            </div>
          ) : (
            actionableOwnerPriorities.slice(0, 3).map((item) => (
              <ActionCenterCard key={item.title} {...item} />
            ))
          )}
        </div>
      </section>
<section className="svx-dashboard-card svx-recent-panel svx-reveal-card svx-05ab-activity">
          <SectionTitle title="Recent Activity" action={<Link to="/app/reports" className="svx-text-link">View all</Link>} />

          {!activity.length ? (
            <EmptyState title="No recent activity" text="New sales, stock changes, expenses, and product updates will appear here." />
          ) : (
            <div className="svx-row-stack">
              {activity.slice(0, 5).map((item) => (
                <DashboardActivityRow
                  key={item.id || `${item.action}-${item.createdAt}`}
                  item={item}
                  formatMoney={money}
                />
              ))}
            </div>
          )}
        </section>
        </div>
      </div>
{(normalizedCategory !== "ELECTRONICS" || activeRepairs > 0 || listingMissingImages > 0) && (
<section className={cx("svx-dashboard-card", "svx-05c-industry", `is-${normalizedCategory.toLowerCase()}`)} aria-label={`${categoryPanel.title} priorities`}>
        <div className="svx-05c-industry-intro">
          <span className="svx-05c-overline">YOUR BUSINESS / {categoryLabel(businessCategory)}</span>
          <div className="svx-05afr-heading">
      <h2>{categoryPanel.title}</h2>
      {normalizedCategory === "ELECTRONICS" && (
        <span className="svx-05afr-badge">
          {categoryPanel.stats.reduce(
            (sum,[,value])=>sum+Number(value||0),0
          ) > 0
            ? "Needs attention" : "All clear"}
        </span>
      )}
    </div>
          <p>{categoryPanel.text}</p>
          <div className="svx-05c-industry-links">
            <Link to={categoryPanel.to}>{categoryPanel.action} <span aria-hidden="true">→</span></Link>
            {normalizedCategory !== "ELECTRONICS" &&
      categoryPanel.secondaryTo !== categoryPanel.to && (
        <Link to={categoryPanel.secondaryTo}>
          {categoryPanel.secondary}
        </Link>
      )}
          </div>
        </div>
        <div className="svx-05c-industry-stats svx-05afr-stats">
          {categoryPanel.stats.map(([label, value]) => (
            <div key={label} className="svx-05c-industry-stat">
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      </section>
)}

      <BusinessStatusPanel
        categoryPanel={categoryPanel}
        category={businessCategory}
        listingPublished={listingPublished}
        listingMissingImages={listingMissingImages}
        subscription={subscription}
      />

      <section className="svx-owner-secondary-grid svx-05aic-listing-only">
        <section className="svx-dashboard-card svx-reveal-card">
          <SectionTitle
            eyebrow="Product listing"
            title="Product listing readiness"
            action={<Badge tone={listingPublished > 0 ? "success" : "neutral"}>{listingPublished} live</Badge>}
          />

          <div className="svx-compact-stat-grid is-three">
            <CompactStat label="Published" value={String(listingPublished)} tone={listingPublished ? "success" : "neutral"} />
            <CompactStat label="Drafts" value={String(listingDrafts)} />
            <CompactStat label="Missing images" value={String(listingMissingImages)} tone={listingMissingImages ? "warning" : "success"} />
          </div>

          {/* STORVEX_LISTINGS_05AH */}
          <div className="svx-05ah-readiness">
            <div className="svx-05ah-readiness-copy">
              <strong>
                {listingMissingImages > 0
                  ? `${listingMissingImages} listing${
                      listingMissingImages === 1 ? "" : "s"
                    } need images`
                  : listingDrafts > 0
                    ? `${listingDrafts} draft listing${
                        listingDrafts === 1 ? "" : "s"
                      } need review`
                    : listingPublished > 0
                      ? `${listingPublished} product${
                          listingPublished === 1 ? "" : "s"
                        } published`
                      : productCount > 0
                        ? "Choose products to list online"
                        : "Start with your first product"}
              </strong>
              <p>
                {listingMissingImages > 0
                  ? "Review missing product images before publishing."
                  : listingDrafts > 0
                    ? "Review draft details and choose what to publish."
                    : listingPublished > 0
                      ? "Review your published listings and keep details accurate."
                      : productCount > 0
                        ? "Products are recorded, but none are reported as published. Review their details and visibility."
                        : "Add products before preparing your online listings."}
              </p>
              <span>Publishing remains an explicit owner action.</span>
            </div>
            <Link to="/app/inventory" className="svx-05ah-action">
              {productCount > 0 ? "Manage Listings" : "Add Products"}
              <span aria-hidden="true">→</span>
            </Link>
          </div>
        </section>

        {/* Subscription management is now in the owner sidebar. */}
      </section>

      <section className="svx-dashboard-sr-only" aria-label="Store summary">
        <p>{tenantName}</p>
        <p>{categoryLabel(businessCategory)}</p>
        <p>{location}</p>
      </section>
    </div>
  );
}