import {
  AlertCircle,
  ArrowRight,
  Clock3,
  PackageCheck,
  ShoppingBag,
  Truck,
} from "lucide-react";
import { useState } from "react";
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

  async function openDocument(orderId) {
    if (documentLoading) return;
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
      setDocumentLoading(false);
    }
  }

  const ordersQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.customerOrders(),
    queryFn:
      loadMarketplaceCustomerOrders,
  marketplaceCustomerRequest,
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
      {documentError ? <p role="alert" className="svx-web04-document-error">{documentError}</p> : null}
      {document ? (
        <div className="svx-web04-document-backdrop" role="presentation" onClick={() => setDocument(null)}>
          <section
            className="svx-web04-document"
            role="dialog"
            aria-modal="true"
            aria-label={`Order summary ${document.orderNumber || ""}`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="svx-web04-document-actions">
              <button type="button" onClick={() => window.print()}>Print summary</button>
              <button type="button" onClick={() => setDocument(null)}>Close</button>
            </div>
            <p className="svx-web04-eyebrow">Storvex Marketplace · Buyer order document</p>
            <h2>{document.receiptNumber ? "Store receipt reference" : "Order summary"}</h2>
            <p>Order {document.orderNumber} · {document.storeName}</p>
            {document.receiptNumber ? (
              <p><strong>Store receipt:</strong> {document.receiptNumber}</p>
            ) : (
              <p>This is an order summary, not proof of payment or a tax receipt.</p>
            )}
            <div className="svx-web04-document-items">
              {(document.items || []).map((item) => (
                <div key={item.id}>
                  <span>{item.name} × {item.quantity}</span>
                  <strong>{formatMoney(item.lineTotal, document.currency)}</strong>
                </div>
              ))}
              <div><span>Subtotal</span><strong>{formatMoney(document.subtotal, document.currency)}</strong></div>
              <div><span>Delivery</span><strong>{formatMoney(document.deliveryFee, document.currency)}</strong></div>
              <div className="svx-web04-document-total"><span>Total</span><strong>{formatMoney(document.total, document.currency)}</strong></div>
            </div>
            <h3>Payment status</h3>
            <p><strong>{document.paymentStatus?.label || "Unavailable"}</strong></p>
            <p>{document.paymentStatus?.message}</p>
            <h3>Refunds and disputes</h3>
            <p><strong>{document.refundDispute?.refund?.label || "Refund progress unavailable"}</strong></p>
            <p>{document.refundDispute?.refund?.message || "Contact the store for a refund update."}</p>
            <p><strong>Disputes:</strong> {document.refundDispute?.dispute?.message || "Dispute progress is not yet available."}</p>
            <p className="svx-web04-document-footnote">For help with a refund or dispute, contact the store using your order tracking page. This document never authorizes payment or a refund.</p>
          </section>
        </div>
      ) : null}
    </section>
  );
}
