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
      {document ? (
        <div className="svx-web04-document-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDocument(null); }}>
          <section
            className="svx-web04-document"
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="svx-web04-document-title"
            aria-describedby="svx-web04-document-disclaimer"
          >
            <header className="svx-web04-document-toolbar">
              <div className="svx-web04-document-brand"><span className="svx-web04-document-brandmark" aria-hidden="true">S</span><span>STORVEX <small>MARKETPLACE</small></span></div>
              <div className="svx-web04-document-actions">
                <button type="button" className="svx-web04-print" onClick={() => window.print()}>Print document</button>
                <button type="button" className="svx-web04-close" ref={closeRef} onClick={() => setDocument(null)} aria-label="Close order summary">×</button>
              </div>
            </header>
            <div className="svx-web04-document-content">
              <div className="svx-web04-document-heading">
                <div>
                  <p className="svx-web04-kicker">ORDER DOCUMENT</p>
                  <h2 id="svx-web04-document-title">{document.receiptNumber ? "Order & receipt reference" : "Order summary"}</h2>
                  <p className="svx-web04-document-subtitle">A clear record of your order with {document.storeName}.</p>
                </div>
                <div className="svx-web04-document-total-highlight">
                  <span>Order total</span>
                  <strong>{formatMoney(document.total, document.currency)}</strong>
                </div>
              </div>
              <div className="svx-web04-document-facts">
                <div><span>ORDER NUMBER</span><strong>{document.orderNumber}</strong></div>
                <div><span>STORE</span><strong>{document.storeName}</strong></div>
                {document.receiptNumber ? <div><span>STORE RECEIPT REFERENCE</span><strong>{document.receiptNumber}</strong></div> : null}
              </div>
              <p id="svx-web04-document-disclaimer" className="svx-web04-document-notice">{document.receiptNumber ? "A store receipt reference does not independently confirm payment or constitute a tax receipt." : "This order summary is not proof of payment or a tax receipt."}</p>
              <section className="svx-web04-document-section" aria-labelledby="svx-web04-items-title">
                <div className="svx-web04-section-head"><h3 id="svx-web04-items-title">Items ordered</h3><span>{(document.items || []).length} {(document.items || []).length === 1 ? "item" : "items"}</span></div>
                <div className="svx-web04-document-items">
                  {(document.items || []).map((item) => (
                    <div className="svx-web04-document-item" key={item.id}>
                      <div><strong>{item.name}</strong><span>Quantity: {item.quantity}</span></div>
                      <strong>{formatMoney(item.lineTotal, document.currency)}</strong>
                    </div>
                  ))}
                </div>
                <div className="svx-web04-document-calculation">
                  <div><span>Subtotal</span><strong>{formatMoney(document.subtotal, document.currency)}</strong></div>
                  <div><span>Delivery</span><strong>{formatMoney(document.deliveryFee, document.currency)}</strong></div>
                  <div className="svx-web04-document-grand-total"><span>Total</span><strong>{formatMoney(document.total, document.currency)}</strong></div>
                </div>
              </section>
              <div className="svx-web04-document-status-grid">
                <section className="svx-web04-status-card" aria-labelledby="svx-web04-payment-title">
                  <span className="svx-web04-status-icon" aria-hidden="true">i</span>
                  <h3 id="svx-web04-payment-title">Payment information</h3>
                  <strong>{document.paymentStatus?.label || "Payment status unavailable"}</strong>
                  <p>{document.paymentStatus?.message || "No independently verified payment update is available."}</p>
                </section>
                <section className="svx-web04-status-card" aria-labelledby="svx-web04-support-title">
                  <span className="svx-web04-status-icon" aria-hidden="true">?</span>
                  <h3 id="svx-web04-support-title">Refunds & disputes</h3>
                  <div className="svx-web04-status-detail"><strong>{document.refundDispute?.refund?.label || "Refund progress unavailable"}</strong><p>{document.refundDispute?.refund?.message || "Contact the store for a refund update."}</p></div>
                  <div className="svx-web04-status-detail"><strong>{document.refundDispute?.dispute?.label || "Dispute progress unavailable"}</strong><p>{document.refundDispute?.dispute?.message || "No authorized dispute update is available."}</p></div>
                  {!document.support?.disputeCaseAvailable ? <p>STORVEX cannot confirm that a dispute case exists for this order.</p> : null}
                </section>
              </div>
              <footer className="svx-web04-document-footer">
                <div className="svx-web04-document-help">
                  <strong>Need help with this order?</strong>
                  <p>Contact the store and provide order reference <b>{document.orderNumber}</b>. Keep any correspondence for your records.</p>
                  {document.support?.storePhone ? <p><strong>Store contact:</strong> {document.support.storePhone}</p> : <p>The store’s direct phone number is unavailable here. Use your order tracking page for available contact details.</p>}
                  <p>Contacting the store does not itself create a dispute or refund case. Do not pay again solely because a status is unavailable.</p>
                </div>
                <span>STORVEX · Buyer order document</span>
              </footer>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
