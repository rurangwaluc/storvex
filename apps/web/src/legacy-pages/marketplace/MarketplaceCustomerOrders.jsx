import { printSellerOrderDocument } from "./sellerOrderPrint.mjs";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowRight,
  Clock3,
  PackageCheck,
  ShoppingBag,
  Truck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  useQuery,
} from "@tanstack/react-query";
import { Link } from "react-router-dom";
import "./MarketplaceBuyerDocuments.css";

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

export default function MarketplaceCustomerOrders() {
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

  const ordersQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.customerOrders(),
    queryFn:
      loadMarketplaceCustomerOrders,
    staleTime: 60_000,
    gcTime: 15 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const orders = Array.isArray(
    ordersQuery.data?.orders,
  )
    ? ordersQuery.data.orders
    : [];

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

  if (!orders.length) {
    return <EmptyOrders />;
  }

  return (
    <section className="svx-customer-orders">
      <div className="svx-customer-orders-heading">
        <div>
          <h2>My orders</h2>
          <p>
            Follow your orders and see what happens next.
          </p>
        </div>

        <strong>
          {orders.length}{" "}
          {orders.length === 1
            ? "order"
            : "orders"}
        </strong>
      </div>

      <div className="svx-customer-orders-list">
        {orders.map((order) => {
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
            <article
              key={order.id}
              className="svx-customer-order-card"
            >
              <header className="svx-customer-order-top">
                <div>
                  <span>Ordered from</span>
                  <h3>{order.storeName}</h3>

                  <p>
                    Order {order.orderNumber}
                  </p>
                </div>

                <div
                  className={`svx-customer-order-status is-${String(
                    order.status || "",
                  ).toLowerCase()}`}
                >
                  <StatusIcon size={16} />
                  {order.statusLabel}
                </div>
              </header>

              <div className="svx-customer-order-body">
                <div className="svx-customer-order-product">
                  {firstItem?.image ? (
                    <img
                      src={firstItem.image}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <span className="svx-customer-order-product-image">
                      <ShoppingBag size={24} />
                    </span>
                  )}

                  <div>
                    <strong>
                      {firstItem?.name ||
                        "Marketplace order"}
                    </strong>

                    {categoryLabel(
                      firstItem?.category,
                    ) ? (
                      <span>
                        {categoryLabel(
                          firstItem?.category,
                        )}
                      </span>
                    ) : null}

                    {remainingItems > 0 ? (
                      <small>
                        Plus {remainingItems} more{" "}
                        {remainingItems === 1
                          ? "product"
                          : "products"}
                      </small>
                    ) : null}
                  </div>
                </div>

                <dl className="svx-customer-order-details">
                  <div>
                    <dt>Placed</dt>
                    <dd>
                      {formatDate(
                        order.placedAt,
                        order.market,
                      )}
                    </dd>
                  </div>

                  <div>
                    <dt>Receive by</dt>
                    <dd>
                      {receiveByLabel(
                        order.fulfilmentMethod,
                      )}
                    </dd>
                  </div>
                </dl>
              </div>

              <footer className="svx-customer-order-footer">
                <div>
                  <span>Order total</span>
                  <strong>
                    {formatMoney(
                      order.total,
                      order.currency,
                    )}
                  </strong>
                </div>

                <button
                  type="button"
                  className="svx-web04-document-open"
                  disabled={documentLoading}
                  onClick={() => void openDocument(order.id)}
                >
                  {documentLoading ? "Loading summary…" : "Order summary"}
                </button>
                <Link
                  to={`/marketplace/orders/${encodeURIComponent(
                    order.trackingToken,
                  )}`}
                  className="svx-customer-order-link"
                >
                  View order
                  <ArrowRight size={17} />
                </Link>
              </footer>
            </article>
          );
        })}
      </div>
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
                <button type="button" className="svx-orderdoc-v3-print" onClick={(event) => printSellerOrderDocument(event.currentTarget.closest(".svx-seller-document"))} aria-label="Print order summary" title="Print order summary">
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
              {(document.refundDispute?.refund?.status && !["UNAVAILABLE", "NONE_RECORDED"].includes(document.refundDispute.refund.status)) ||
                (document.refundDispute?.dispute?.status && !["UNAVAILABLE", "NONE_RECORDED"].includes(document.refundDispute.dispute.status)) ? (
                  <section className="svx-seller-document-case" aria-label="Refund and dispute information">
                    <strong>Refunds &amp; disputes</strong>
                    <p>{document.refundDispute?.refund?.label || "Refund progress unavailable"}</p>
                    <p>{document.refundDispute?.dispute?.label || "Dispute progress unavailable"}</p>
                  </section>
                ) : null}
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
