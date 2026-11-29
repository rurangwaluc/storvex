import "./MarketplaceBuyerTabs.css";
import BuyerOrderDetails from "./MarketplaceBuyerOrderDetails";
import "./MarketplacePremiumOrders.css";
import { BuyerPagination } from "./MarketplaceBuyerPagination";
import { useNavigate } from "react-router-dom";
import { printSellerOrderDocument } from "./sellerOrderPrint.mjs";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowRight,
  Clock3,
  PackageCheck,
  ShoppingBag,
  MessageCircleWarning,
  ChevronDown,
  Check,
  Truck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  useQuery,
} from "@tanstack/react-query";
import { Link } from "react-router-dom";
import "./MarketplaceBuyerDocuments.css";
import "./MarketplaceBuyerDisputes.css";
import "./MarketplaceWeb04ReasonMenuFix.css";

import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import {
  loadMarketplaceCustomerOrders,
  marketplaceCustomerRequest,
} from "../../services/marketplaceCustomerAuth";
import {
  formatMoney,
} from "./MarketplaceHome";

function formatDate(
  value,
  market,
) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const locale =
    String(
      market?.locale || "en",
    ).trim() || "en";

  const timezone =
    String(
      market?.timezone || "",
    ).trim() || undefined;

  try {
    return new Intl.DateTimeFormat(
      locale,
      {
        dateStyle: "medium",
        ...(timezone
          ? {
              timeZone: timezone,
            }
          : {}),
      },
    ).format(date);
  } catch {
    return new Intl.DateTimeFormat(
      "en",
      {
        dateStyle: "medium",
      },
    ).format(date);
  }
}

function receiveByLabel(value) {
  return value === "DELIVERY"
    ? "Delivery"
    : "Store pickup";
}

function categoryLabel(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();

  if (
    normalized.includes("electronic") ||
    normalized.includes("phone") ||
    normalized.includes("computer")
  ) {
    return "Electronics";
  }

  if (
    normalized.includes("hardware") ||
    normalized.includes("building") ||
    normalized.includes("construction")
  ) {
    return "Hardware and building materials";
  }

  if (
    normalized.includes("home") ||
    normalized.includes("kitchen") ||
    normalized.includes("household")
  ) {
    return "Home and kitchen materials";
  }

  if (
    normalized.includes("light") ||
    normalized.includes("bulb") ||
    normalized.includes("lamp")
  ) {
    return "Lighting";
  }

  if (
    normalized.includes("spare") ||
    normalized.includes("part") ||
    normalized.includes("replacement")
  ) {
    return "Spare parts";
  }

  return "";
}

function statusIcon(status) {
  if (
    status === "COMPLETED" ||
    status === "READY_FOR_PICKUP"
  ) {
    return PackageCheck;
  }

  if (status === "OUT_FOR_DELIVERY") {
    return Truck;
  }

  if (
    status === "REJECTED" ||
    status === "CANCELLED" ||
    status === "DELIVERY_FAILED"
  ) {
    return AlertCircle;
  }

  return Clock3;
}

const ISSUE_REASONS = Object.freeze([
  { value: "DELIVERY_ISSUE", label: "Delivery or pickup issue" },
  { value: "ITEM_ISSUE", label: "Item issue" },
  { value: "PAYMENT_ISSUE", label: "Payment concern" },
  { value: "OTHER", label: "Other order issue" },
]);

function OrderIssueAction({ order, onViewProgress }) {
  const [expanded, setExpanded] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonOpen, setReasonOpen] = useState(false);
  const reasonMenuRef = useRef(null);
  const reasonOptionsRef = useRef([]);
  const reasonPopoverRef = useRef(null);
  const [reasonPosition, setReasonPosition] = useState(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState(null);
  const pendingRef = useRef(false);

  useEffect(() => {
    if (!reasonOpen) return undefined;

    function reposition() {
      const trigger = reasonMenuRef.current?.querySelector(".svx-web04-reason-trigger");
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const menuHeight = 224;
      const gap = 8;
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const above = spaceBelow < menuHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(100, Math.min(menuHeight, above ? spaceAbove - gap : spaceBelow - gap));
      const background = window.getComputedStyle(trigger.closest(".svx-customer-order-card") || document.body).backgroundColor;
      const channels = background.match(/[\d.]+/g)?.slice(0, 3).map(Number) || [];
      const dark = channels.length === 3 && channels.every(Number.isFinite)
        ? (channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722) < 128
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
      setReasonPosition({
        top: above ? Math.max(8, rect.top - maxHeight - gap) : rect.bottom + gap,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.min(rect.width, window.innerWidth - 16) - 8)),
        width: Math.min(rect.width, window.innerWidth - 16),
        maxHeight,
        dark,
      });
    }
    function dismiss(event) {
      if (!reasonMenuRef.current?.contains(event.target) && !reasonPopoverRef.current?.contains(event.target)) {
        setReasonOpen(false);
      }
    }
    function escape(event) {
      if (event.key === "Escape") {
        setReasonOpen(false);
        reasonMenuRef.current?.querySelector(".svx-web04-reason-trigger")?.focus();
      }
    }
    reposition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [reasonOpen]);

  function selectReason(value) {
    setReason(value);
    setReasonOpen(false);
    reasonMenuRef.current?.querySelector(".svx-web04-reason-trigger")?.focus();
  }

  function onReasonKeyDown(event) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const focusedIndex = reasonOptionsRef.current.findIndex(option => option === document.activeElement);
    const selectedIndex = ISSUE_REASONS.findIndex(item => item.value === reason);
    const activeIndex = focusedIndex >= 0 ? focusedIndex : selectedIndex;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? ISSUE_REASONS.length - 1
      : event.key === "ArrowDown" ? (activeIndex + 1 + ISSUE_REASONS.length) % ISSUE_REASONS.length
      : (activeIndex < 0 ? ISSUE_REASONS.length - 1 : (activeIndex - 1 + ISSUE_REASONS.length) % ISSUE_REASONS.length);
    setReasonOpen(true);
    requestAnimationFrame(() => reasonOptionsRef.current[next]?.focus());
  }

  async function submitIssue(event) {
    event.preventDefault();
    if (pendingRef.current || !reason || !order?.id) return;
    pendingRef.current = true;
    setPending(true);
    setResult(null);
    try {
      const response = await marketplaceCustomerRequest(
        `/marketplace/customer/orders/${encodeURIComponent(order.id)}/disputes`,
        { method: "POST", body: { reason } },
      );
      if (!response || !["OPEN", "UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"].includes(response.status)) {
        throw new Error("Case confirmation is unavailable. Please check the order summary before trying again.");
      }
      setResult({ ok: true, message: "Your issue has been recorded. Review its current status in your order summary. This does not confirm a refund or payment." });
      setExpanded(false);
    } catch (error) {
      const message = error?.status === 401
        ? "Your session has ended. Sign in again to report an issue."
        : error?.status === 404
          ? "This order cannot be used to open a case. Check the order details or contact the store."
          : error?.status === 503
            ? "Issue reporting is temporarily unavailable. Contact the store using your order details."
            : error?.message || "We could not confirm your request. Check the order summary before trying again.";
      setResult({ ok: false, message });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <div className="svx-web04-issue">
      <p className="svx-web04-issue-prompt">Need help with an order or dispute?</p>
      <button
        type="button"
        className="svx-web04-issue-toggle"
        aria-expanded={expanded}
        onClick={() => { setExpanded(value => !value); setReasonOpen(false); setResult(null); }}
        disabled={pending}
      >
        <MessageCircleWarning size={17} aria-hidden="true" />
        Report an issue
      </button>
      {expanded ? (
        <form className="svx-web04-issue-form" onSubmit={submitIssue}>
          <label htmlFor={`svx-web04-issue-${order.id}`}>What went wrong with this order?</label>
          <div className="svx-web04-reason" ref={reasonMenuRef} onKeyDown={onReasonKeyDown}>
            <button
              id={`svx-web04-issue-${order.id}`}
              type="button"
              className="svx-web04-reason-trigger"
              aria-haspopup="listbox"
              aria-expanded={reasonOpen}
              aria-controls={`svx-web04-reason-options-${order.id}`}
              disabled={pending}
              onClick={() => setReasonOpen(value => !value)}
            >
              <span className={reason ? "is-selected" : "is-placeholder"}>
                {ISSUE_REASONS.find(item => item.value === reason)?.label || "Select an issue type"}
              </span>
              <ChevronDown size={18} aria-hidden="true" />
            </button>
            {reasonOpen && reasonPosition ? createPortal(
              <div
                ref={reasonPopoverRef}
                id={`svx-web04-reason-options-${order.id}`}
                className={`svx-web04-reason-options svx-web04-reason-popover ${reasonPosition.dark ? "is-dark" : "is-light"}`}
                role="listbox"
                aria-label="Issue type"
                onKeyDown={onReasonKeyDown}
                style={{
                  position: "fixed",
                  top: reasonPosition.top,
                  left: reasonPosition.left,
                  width: reasonPosition.width,
                  maxHeight: reasonPosition.maxHeight,
                  zIndex: 1100,
                }}
              >
                {ISSUE_REASONS.map((item, index) => (
                  <button
                    key={item.value}
                    ref={element => { reasonOptionsRef.current[index] = element; }}
                    type="button"
                    role="option"
                    aria-selected={reason === item.value}
                    className={reason === item.value ? "svx-web04-reason-option is-selected" : "svx-web04-reason-option"}
                    onClick={() => selectReason(item.value)}
                  >
                    <span>{item.label}</span>
                    {reason === item.value ? <Check size={17} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>, document.body
            ) : null}
          </div>
          <p>The store or authorized team may review your case. Submitting an issue does not authorize a refund or confirm payment.</p>
          <div className="svx-web04-issue-form-actions">
            <button type="submit" disabled={pending || !reason}>
              {pending ? "Submitting…" : "Submit issue"}
            </button>
            <button type="button" onClick={() => setExpanded(false)} disabled={pending}>Cancel</button>
          </div>
        </form>
      ) : null}
      {result ? (
        <div role={result.ok ? "status" : "alert"} className={result.ok ? "svx-web04-issue-result is-success" : "svx-web04-issue-result"}>
          <p>{result.message}</p>
          {result.ok ? <button type="button" onClick={onViewProgress}>View case progress</button> : null}
        </div>
      ) : null}
    </div>
  );
}

function OrdersSkeleton() {
  return (
    <section
      className="svx-customer-orders"
      aria-busy="true"
      aria-label="Loading your orders"
    >
      <div className="svx-customer-orders-heading">
        <div>
          <span className="svx-customer-order-skeleton is-heading" />
          <span className="svx-customer-order-skeleton is-copy" />
        </div>
      </div>

      <div className="svx-customer-orders-list">
        {[1, 2].map((item) => (
          <div
            key={item}
            className="svx-customer-order-card is-skeleton"
          >
            <div className="svx-customer-order-top">
              <span className="svx-customer-order-skeleton is-store" />
              <span className="svx-customer-order-skeleton is-status" />
            </div>

            <span className="svx-customer-order-skeleton is-product" />

            <div className="svx-customer-order-skeleton-details">
              <span />
              <span />
              <span />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function EmptyOrders() {
  return (
    <section className="svx-customer-orders">
      <div className="svx-customer-orders-heading">
        <div>
          <h2>My orders</h2>
          <p>
            Your Marketplace orders will appear here.
          </p>
        </div>
      </div>

      <div className="svx-customer-orders-empty">
        <ShoppingBag
          size={30}
          aria-hidden="true"
        />

        <h3>You have not placed an order yet</h3>

        <p>
          Browse products and place your first order.
        </p>

        <Link to="/marketplace">
          Browse products
          <ArrowRight size={17} />
        </Link>
      </div>
    </section>
  );
}

export default function MarketplaceCustomerOrders({deepOrderId = null}) {
  const [supportId, setSupportId] = useState(null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [range, setRange] = useState("all");
  const [page,setPage]=useState(1);
  const [size,setSize]=useState(10);
  const [sort,setSort]=useState("latest");
  const [dates,setDates]=useState({from:"",to:""});
  const [draft,setDraft]=useState({from:"",to:""});
  const navigate=useNavigate();
  const scroll=useRef(null);
  const [debounced,setDebounced]=useState("");
  useEffect(()=>{const timer=setTimeout(()=>setDebounced(search),250);return ()=>clearTimeout(timer);},[search]);
  useEffect(()=>{if(!deepOrderId&&scroll.current!==null){const y=scroll.current;scroll.current=null;requestAnimationFrame(()=>window.scrollTo(0,y));}},[deepOrderId]);
  function orderPath(id){return `/marketplace/account?order=${encodeURIComponent(id)}`;}
  function openOrder(id){scroll.current=window.scrollY;setSupportId(null);navigate(orderPath(id));}

  const [document, setDocument] = useState(null);
  const [documentError, setDocumentError] = useState("");
  const [documentLoading, setDocumentLoading] = useState(false);
  const [lastRequestedOrderId, setLastRequestedOrderId] = useState(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const documentPendingRef = useRef(false);

  useEffect(() => {
    if (!document) return undefined;
    const previouslyFocused = window.document.activeElement;
    closeRef.current?.focus();
    function onKeyDown(event) {
      if (event.key === "Escape") setDocument(null);
      // Keep keyboard focus inside the modal while it is open.
      if (event.key === "Tab" && dialogRef.current) {
        const elements = Array.from(dialogRef.current.querySelectorAll("button:not([disabled]), a[href]"));
        if (!elements.length) return;
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (event.shiftKey && window.document.activeElement === first) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && window.document.activeElement === last) {
          event.preventDefault(); first.focus();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [document]);

  async function openDocument(orderId) {
    if (documentPendingRef.current) return;
    documentPendingRef.current = true;
    setLastRequestedOrderId(orderId);
    setDocumentLoading(true);
    setDocumentError("");
    try {
      const result = await marketplaceCustomerRequest(
        `/marketplace/customer/orders/${encodeURIComponent(orderId)}/document`,
      );
      if (!result?.document) throw new Error("Order summary is unavailable.");
      setDocument(result.document);
    } catch {
      setDocumentError("Could not load this order summary. Try again or contact the store.");
    } finally {
      documentPendingRef.current = false;
      setDocumentLoading(false);
    }
  }

  const params = new URLSearchParams(deepOrderId ? {orderId:deepOrderId} : {page:String(page),size:String(size),group:filter,search:debounced,range,sort,...(range==="custom"?dates:{})});
  const ordersQuery=useQuery({queryKey:[...marketplaceQueryKeys.customerOrders(),"premium",params.toString()],queryFn:()=>marketplaceCustomerRequest(`/marketplace/customer/orders?${params}`),staleTime:30000,retry:1,refetchOnWindowFocus:false});
  const orders=Array.isArray(ordersQuery.data?.orders)?ordersQuery.data.orders:[];
  const group = order => order.status === "COMPLETED" ? "completed" : ["REJECTED", "CANCELLED"].includes(order.status) ? "cancelled" : ["REQUESTED", "CONFIRMED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"].includes(order.status) ? "active" : "other";
  const filters=[["all","All orders"],["active","Active"],["completed","Completed"],["cancelled","Cancelled"]];
  const total=ordersQuery.data?.total||0, current=ordersQuery.data?.page||1;
  const listing={start:(current-1)*size,end:Math.min(current*size,total),current,pages:Math.max(1,Math.ceil(total/size)),setPage:n=>{setPage(n);setSupportId(null);}};
  const visible=orders;
  useEffect(()=>{if(!deepOrderId&&ordersQuery.data&&current!==page)setPage(current);},[deepOrderId,ordersQuery.data,current,page]);
  const error =
    ordersQuery.error?.message ||
    "We could not load your orders.";

  if (ordersQuery.isPending) {
    return <OrdersSkeleton />;
  }

  if (ordersQuery.isError) {
    return (
      <section className="svx-customer-orders">
        <div className="svx-customer-orders-heading">
          <div>
            <h2>My orders</h2>
            <p>
              Orders placed using your account.
            </p>
          </div>
        </div>

        <div className="svx-customer-orders-error">
          <AlertCircle size={26} />

          <div>
            <h3>We could not load your orders</h3>
            <p>{error}</p>
          </div>

          <button
            type="button"
            onClick={() =>
              void ordersQuery.refetch()
            }
          >
            Try again
          </button>
        </div>
      </section>
    );
  }

  if (deepOrderId && !orders.some(order => String(order.id) === deepOrderId)) {
    return <section className="ba08"><Link className="ba08-back" to="/marketplace/account">Back to my orders</Link><p role="alert">This order is not available in your account.</p></section>;
  }

  if (!deepOrderId && !orders.length && !total && filter==="all" && !debounced && range==="all") {
    return <>{deepOrderId && <p role="alert">This order is not available in your account.</p>}<EmptyOrders /></>;
  }

  return (
    <section className="svx-customer-orders">
      {deepOrderId ? <BuyerOrderDetails key={deepOrderId} order={orders.find(order => String(order.id) === deepOrderId)} onSummary={openDocument} summaryLoading={documentLoading} IssueAction={OrderIssueAction}/> : <>
      <div className="svx-customer-orders-heading">
        <div>
          <h2 className="ba03-sr-only">My orders</h2>
        </div>

        <strong>
          {orders.length}{" "}
          {orders.length === 1
            ? "order"
            : "orders"}
        </strong>
      </div>

      <div className="ba02-filters" aria-label="Filter orders">{filters.map(([key,label]) => <button type="button" key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key);setPage(1);}}>{label} ({ordersQuery.data?.counts?.[key] ?? 0})</button>)}</div>
      <div className="ba02-search ba-premium-toolbar"><input type="search" aria-label="Search orders" placeholder="Search by product, store or order number" value={search} maxLength={150} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
      <details className="ba03-date"><summary><Clock3 size={15}/>{({all:"All dates",30:"Last 30 days",90:"Last 90 days",365:"Last year",custom:"Custom dates"})[range]}<ChevronDown size={15}/></summary><div className="ba03-date-options">{[["all","All dates"],["30","Last 30 days"],["90","Last 90 days"],["365","Last year"]].map(([value,label])=><button key={value} type="button" aria-pressed={range===value} onClick={e=>{setRange(value);setPage(1);e.currentTarget.closest("details").open=false;}}>{label}{range===value&&<Check size={14}/>}</button>)}<form onSubmit={e=>{e.preventDefault();if(draft.from&&draft.to&&draft.from<=draft.to){setDates(draft);setRange("custom");setPage(1);e.currentTarget.closest("details").open=false;}}}><label>From<input type="date" required value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label><label>To<input type="date" required min={draft.from} value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/></label><button type="submit">Apply dates</button></form></div></details>
      <details className="ba03-date"><summary>{sort==="latest"?"Latest first":"Oldest first"}<ChevronDown size={15}/></summary><div className="ba03-date-options">{[["latest","Latest first"],["oldest","Oldest first"]].map(([value,label])=><button key={value} type="button" aria-pressed={sort===value} onClick={e=>{setSort(value);setPage(1);e.currentTarget.closest("details").open=false;}}>{label}</button>)}</div></details></div>
      {!visible.length && <div className="ba01-card ba01-empty">No matching orders. <button className="ba01-secondary" onClick={()=>{setSearch("");setFilter("all");setRange("all");setPage(1);}}>Clear filters</button></div>}
      <div className="svx-customer-orders-list">
        {visible.map((order) => {
          const StatusIcon =
            statusIcon(order.status);

          const firstItem =
            order.items?.[0];

          const remainingItems =
            Math.max(
              0,
              Number(order.itemCount || 0) - 1,
            );

          return (
            <article key={order.id} className="svx-customer-order-card ba03-order ba-premium-order" onClick={e=>{if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.target.closest("a,button,input,select,textarea,summary,label,form,[role=region]" )||window.getSelection()?.toString())return;openOrder(order.id);}}>
              <header className="ba03-order-head">
                <strong>Order {order.orderNumber}</strong>
                <span><Clock3 size={14}/> {formatDate(order.placedAt,order.market)}</span>
                <span><Truck size={14}/> {receiveByLabel(order.fulfilmentMethod)}</span>
                <span className="ba03-order-status" data-status={order.status}><StatusIcon size={15}/>{order.statusLabel}</span>
              </header>
              <div className="ba03-order-body">
                <div className="ba03-product">
                  <div className="ba03-product-image">{firstItem?.image ? <img src={firstItem.image} alt="" loading="lazy"/> : <ShoppingBag size={24}/>}</div>
                  <div className="ba03-product-copy"><strong>{firstItem?.name || "Marketplace order"}</strong><span>{order.storeName}</span><div className="ba03-price"><strong>{formatMoney(order.total,order.currency)}</strong>{remainingItems > 0 && <small>+ {remainingItems} more {remainingItems===1?"product":"products"}</small>}</div></div>
                </div>
                <div className="ba03-order-actions">
                  {order.id && <Link className={group(order)==="active" ? "ba01-primary" : "ba01-secondary"} to={orderPath(order.id)} onClick={()=>{scroll.current=window.scrollY;setSupportId(null);}}>{group(order)==="active"?"Track order":"View order"}<ArrowRight size={16}/></Link>}
                  <button type="button" className="ba01-secondary" disabled={documentLoading} onClick={()=>void openDocument(order.id)}>{documentLoading && lastRequestedOrderId===order.id ? "Loading…" : "Order summary"}</button>
                  <button type="button" className="ba01-secondary ba03-more-trigger" aria-label={`Order support for ${order.orderNumber}`} aria-expanded={supportId===order.id} onClick={()=>setSupportId(id=>id===order.id?null:order.id)}>…</button>
                </div>
              </div>
              {supportId===order.id && <div className="ba03-support" role="region" aria-label="Order support"><OrderIssueAction order={order} onViewProgress={()=>void openDocument(order.id)}/></div>}
            </article>
          );
        })}
      </div>
      <div className="ba-premium-pagination">
<div className="ba-premium-page-count" aria-live="polite">
  Showing {total ? listing.start + 1 : 0}–{listing.end} of {total} orders
</div>
<nav className="ba-premium-page-nav" aria-label="Order pages">
  <button type="button"
    aria-label="Previous page"
    disabled={listing.current <= 1}
    onClick={()=>listing.setPage(listing.current-1)}>
    ‹
  </button>
  {Array.from(new Set([
    1,
    listing.current-1,
    listing.current,
    listing.current+1,
    listing.pages
  ])).filter(n=>n>=1&&n<=listing.pages)
    .sort((a,b)=>a-b).map((n,i,all)=>
      <span className="ba-premium-page-item" key={n}>
        {i>0&&n-all[i-1]>1&&<span>…</span>}
        <button type="button"
          aria-label={`Page ${n}`}
          aria-current={n===listing.current?"page":undefined}
          onClick={()=>listing.setPage(n)}>
          {n}
        </button>
      </span>
    )}
  <button type="button"
    aria-label="Next page"
    disabled={listing.current>=listing.pages}
    onClick={()=>listing.setPage(listing.current+1)}>
    ›
  </button>
</nav>
<details className="ba03-date"><summary>Rows per page: {size}<ChevronDown size={15}/></summary><div className="ba03-date-options">{[10,20,50].map(n=><button key={n} type="button" aria-pressed={n===size} onClick={e=>{setSize(n);setPage(1);e.currentTarget.closest("details").open=false;}}>{n}</button>)}</div></details></div>
      </>}
      {documentError ? (
        <div className="svx-web04-document-error" role="alert">
          <p>{documentError}</p>
          {lastRequestedOrderId ? (
            <button type="button" disabled={documentLoading}
              onClick={() => void openDocument(lastRequestedOrderId)}>
              {documentLoading ? "Trying again…" : "Retry order summary"}
            </button>
          ) : null}
        </div>
      ) : null}
      {document ? createPortal(
        <div className="svx-orderdoc-v3-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDocument(null); }}>
          <section
            className="svx-orderdoc-v3 svx-seller-document"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="svx-orderdoc-v3-title"
            aria-describedby="svx-orderdoc-v3-disclaimer"
          >
            <header className="svx-orderdoc-v3-toolbar">
              <h2 id="svx-orderdoc-v3-title">Order summary</h2>
              <div className="svx-orderdoc-v3-actions">
                <button type="button" className="svx-orderdoc-v3-print" onClick={(event) => printSellerOrderDocument(event.currentTarget.closest(".svx-seller-document"))} aria-label="Print summary" title="Print summary">
                  <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9V3h12v6"/><rect x="6" y="14" width="12" height="7" rx="1"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M18 12h.01"/></svg>
                </button>
                <button type="button" className="svx-orderdoc-v3-close" ref={closeRef} onClick={() => setDocument(null)} aria-label="Close order summary">×</button>
              </div>
            </header>
            <div className="svx-orderdoc-v3-content">
              <div className="svx-seller-document-heading">
                <div className="svx-seller-document-store">
                  <span className="svx-seller-document-caption">ORDERED FROM</span>
                  <strong>{document.storeName}</strong>
                  {document.support?.storePhone ? <span>Contact: {document.support.storePhone}</span> : null}
                </div>
                <div className="svx-seller-document-ref">
                  <span className="svx-seller-document-caption">ORDER SUMMARY</span>
                  <strong>{document.orderNumber}</strong>
                  {document.placedAt ? <span>{formatDate(document.placedAt)}</span> : null}
                </div>
              </div>
              <div className="svx-seller-document-facts">
                <div><span>Order status</span><strong>{String(document.status || "Not available").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}</strong></div>
                <div><span>Fulfilment</span><strong>{receiveByLabel(document.fulfilmentMethod)}</strong></div>
                {document.receiptNumber ? <div><span>Store receipt reference</span><strong>{document.receiptNumber}</strong></div> : null}
              </div>
              <section className="svx-orderdoc-v3-section" aria-labelledby="svx-web04-items-title">
                <h3 id="svx-web04-items-title">Items ordered</h3>
                <div className="svx-seller-document-items-head" aria-hidden="true"><span>Item</span><span>Qty</span><span>Unit price</span><span>Amount</span></div>
                <div className="svx-seller-document-items">
                  {(document.items || []).map((item) => (
                    <div className="svx-seller-document-item" key={item.id}>
                      <strong>{item.name}</strong>
                      <span className="svx-seller-document-item-qty">{item.quantity}</span>
                      <span>{item.unitPrice == null ? "—" : formatMoney(item.unitPrice, document.currency)}</span>
                      <strong>{formatMoney(item.lineTotal, document.currency)}</strong>
                    </div>
                  ))}
                </div>
                <div className="svx-orderdoc-v3-calculation">
                  <div><span>Subtotal</span><strong>{formatMoney(document.subtotal, document.currency)}</strong></div>
                  <div><span>Delivery</span><strong>{formatMoney(document.deliveryFee, document.currency)}</strong></div>
                  <div className="svx-orderdoc-v3-grand-total"><span>Order total</span><strong>{formatMoney(document.total, document.currency)}</strong></div>
                </div>
              </section>
              <section className="svx-seller-document-payment" aria-label="Payment verification">
                <div><strong>Payment status</strong><p>{document.paymentStatus?.label || "Payment confirmation unavailable"}</p></div>
                <p>{document.paymentStatus?.message || "No independently verified payment update is available."}</p>
              </section>
              <section className="svx-seller-document-case" aria-label="Refunds and disputes">
                <h3>Refunds and disputes</h3>
                {(document.refundDispute?.refund?.status && !["UNAVAILABLE", "NONE_RECORDED"].includes(document.refundDispute.refund.status)) ||
                  (document.refundDispute?.dispute?.status && !["UNAVAILABLE", "NONE_RECORDED"].includes(document.refundDispute.dispute.status)) ? (
                  <>
                    {document.refundDispute?.dispute?.status && !["UNAVAILABLE", "NONE_RECORDED"].includes(document.refundDispute.dispute.status) ? (
                      <>
                        <strong>Your reported issue</strong>
                        <p><b>Status: {({
                          OPEN: "Received",
                          UNDER_REVIEW: "Being reviewed",
                          WAITING_FOR_BUYER: "More information needed",
                          RESOLVED: "Resolved",
                          CLOSED: "Closed",
                        })[document.refundDispute.dispute.status] || document.refundDispute.dispute.label || "Update unavailable"}</b></p>
                        <p>{({
                          OPEN: "Your issue has been recorded. The store can now review it.",
                          UNDER_REVIEW: "Your issue is being reviewed. No outcome has been confirmed yet.",
                          WAITING_FOR_BUYER: "More details are needed to continue reviewing your issue. Please contact the store using the contact details on this order.",
                          RESOLVED: "Your issue is marked resolved. This does not confirm a payment or refund.",
                          CLOSED: "Your issue is marked closed. This does not confirm a payment or refund.",
                        })[document.refundDispute.dispute.status] || document.refundDispute.dispute.message || "Please contact the store for an update."}</p>
                      </>
                    ) : null}
                    {document.refundDispute?.refund?.status && !["UNAVAILABLE", "NONE_RECORDED"].includes(document.refundDispute.refund.status) ? (
                      <><strong>Refund update</strong><p>{document.refundDispute.refund.label || "Refund update unavailable"}</p></>
                    ) : null}
                    <p>Payment and refunds are handled separately.</p>
                  </>
                ) : (
                  <p>No refund or dispute has been recorded for this order.</p>
                )}
              </section>
              <footer className="svx-seller-document-footer">
                <div><strong>{document.storeName}</strong><span>{document.support?.storePhone ? `Contact: ${document.support.storePhone}` : "Contact the store using your order tracking page"}</span></div>
                <p id="svx-orderdoc-v3-disclaimer">Store order summary only — not proof of payment or a tax receipt. Do not pay again solely because payment status is unavailable.</p>
              </footer>
            </div>
          </section>
        </div>, window.document.body
      ) : null}
    </section>
  );
}
