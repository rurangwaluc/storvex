import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  MapPin,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  GitCompareArrows,
  Heart,
  Minus,
  Package,
  Plus,
  ShoppingCart,
  Store,
  Trash2,
  X,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { createPortal } from "react-dom";

import MarketplaceRequestPanel from "./MarketplaceRequestPanel";
import {
  marketplaceProductAvailable,
} from "./marketplaceCustomerStore";


import {
  marketplaceComparisonCategory,
  marketplaceComparisonFields,
  marketplaceFieldValue,
} from "./marketplaceCategoryDefinitions";

function cleanString(value) {
  return String(value || "").trim();
}

function formatMoney(value, currency) {
  const amount = Math.max(
    0,
    Number(value || 0),
  );

  const code =
    cleanString(currency).toUpperCase();

  if (!code) {
    return new Intl.NumberFormat(
      "en",
      {
        maximumFractionDigits: 2,
      },
    ).format(amount);
  }

  try {
    return new Intl.NumberFormat(
      "en",
      {
        style: "currency",
        currency: code,
        currencyDisplay: "code",
      },
    )
      .format(amount)
      .replace(/\u00a0/g, " ");
  } catch {
    return `${code} ${amount.toLocaleString()}`;
  }
}

function productUrl(item) {
  return `/marketplace/${encodeURIComponent(
    item.seller.slug,
  )}/${encodeURIComponent(item.slug)}`;
}

function EmptyPanel({ icon: Icon, title, text }) {
  return (
    <div className="svx-marketplace-customer-empty">
      <Icon size={28} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}

function ProductIdentity({ item, onClose }) {
  const [imageFailed, setImageFailed] =
    useState(false);

  const unavailable =
    item.seller.temporarilyClosed ||
    !marketplaceProductAvailable(item);

  const imageUrl =
    item.image?.thumbnailUrl ||
    item.image?.url ||
    "";

  return (
    <div className="svx-marketplace-customer-product">
      <Link
        to={productUrl(item)}
        className="svx-marketplace-customer-product-image"
        onClick={onClose}
        aria-label={`View ${item.title}`}
      >
        {imageUrl && !imageFailed ? (
          <img
            src={imageUrl}
            alt=""
            width={
              Number(
                item.image?.thumbnailWidth,
              ) || 480
            }
            height={
              Number(
                item.image?.thumbnailHeight,
              ) || 480
            }
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <span className="svx-marketplace-product-placeholder">
            <Package
              size={30}
              strokeWidth={1.7}
              aria-hidden="true"
            />
            <small>Image unavailable</small>
          </span>
        )}
      </Link>

      <div className="svx-marketplace-customer-product-copy">
        <div className="svx-marketplace-customer-product-store">
          <Store
            size={14}
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>{item.seller.name}</span>
        </div>

        <Link
          to={productUrl(item)}
          className="svx-marketplace-customer-product-title"
          onClick={onClose}
        >
          {item.title}
        </Link>
        {item.category ? <span className="svx-cart-product-category">{item.category}</span> : null}

        <span
          className={[
            "svx-marketplace-customer-product-status",
            unavailable
              ? "is-unavailable"
              : "is-available",
          ].join(" ")}
        >
          {item.seller.temporarilyClosed
            ? "Store temporarily closed"
            : unavailable
              ? "Currently unavailable"
              : "In stock"}
        </span>

        <strong className="svx-marketplace-customer-product-price">
          {formatMoney(item.price, item.currency)}
        </strong>
      </div>
    </div>
  );
}

function CartProductIdentity({ item, onClose }) {
  const [imageFailed, setImageFailed] =
    useState(false);

  const unavailable =
    item.seller.temporarilyClosed ||
    !marketplaceProductAvailable(item);

  const imageUrl =
    item.image?.thumbnailUrl ||
    item.image?.url ||
    "";

  return (
    <div className="c01-product">
      <Link
        to={productUrl(item)}
        className="c01-product-image"
        onClick={onClose}
        aria-label={`View ${item.title}`}
      >
        {imageUrl && !imageFailed ? (
          <img
            src={imageUrl}
            alt=""
            width={
              Number(
                item.image?.thumbnailWidth,
              ) || 480
            }
            height={
              Number(
                item.image?.thumbnailHeight,
              ) || 480
            }
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <span className="c01-placeholder">
            <Package
              size={30}
              strokeWidth={1.7}
              aria-hidden="true"
            />
            <small>Image unavailable</small>
          </span>
        )}
      </Link>

      <div className="c01-product-copy">
        <div className="c01-product-store">
          <Store
            size={14}
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>{item.seller.name}</span>
        </div>

        <Link
          to={productUrl(item)}
          className="c01-product-title"
          onClick={onClose}
        >
          {item.title}
        </Link>
        {item.category ? <span className="c01-category">{item.category}</span> : null}

        <span
          className={[
            "c01-product-status",
            unavailable
              ? "is-unavailable"
              : "is-available",
          ].join(" ")}
        >
          {item.seller.temporarilyClosed
            ? "Store temporarily closed"
            : unavailable
              ? "Currently unavailable"
              : "In stock"}
        </span>

        <strong className="c01-product-price">
          {formatMoney(item.price, item.currency)}
        </strong>
      </div>
    </div>
  );
}

export function CartPanel({ store, onClose, notify, drawer = false, initialReview = false, onReviewBack, checkoutSession }) {
  const requestOpen = !drawer && initialReview;
  const navigate = useNavigate();
  function viewFullCart(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // Category routes are native Next.js pages; preserve their document handoff.
    if (window.location.pathname.startsWith("/marketplace/category/")) return;
    event.preventDefault();
    onClose?.();
    navigate("/marketplace/cart");
  }
  const excluded = store.cartExcluded || [];
  const setExcluded = store.setCartExcluded;
  const onProductNavigate = drawer ? onClose : undefined;
  const itemKeys = store.cart.map((item) => item.key);
  const excludedSet = new Set(excluded);
  const selectedItems = store.cart.filter((item) => !excludedSet.has(item.key));
  const selectedCount = selectedItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const groups = Array.from(store.cart.reduce((map, item) => {
    const slug = cleanString(item?.seller?.slug);
    const label = cleanString(item?.seller?.name) || "Store";
    const key = slug || label;
    if (!map.has(key)) map.set(key, { key, slug, label, items: [] });
    map.get(key).items.push(item);
    return map;
  }, new Map()).values());
  const subtotalGroups = Array.from(selectedItems.reduce((map, item) => {
    const slug = cleanString(item?.seller?.slug);
    const label = cleanString(item?.seller?.name) || "Store";
    const currency = cleanString(item?.currency).toUpperCase();
    const key = JSON.stringify([slug || label, currency]);
    if (!map.has(key)) map.set(key, { key, slug, label, currency, amount: 0 });
    const price = Number(item?.price);
    const quantity = Number(item?.quantity);
    map.get(key).amount += Number.isFinite(price) && price >= 0 && Number.isFinite(quantity) && quantity > 0
      ? price * quantity : 0;
    return map;
  }, new Map()).values());
  const selectedSellerCount = new Set(selectedItems.map((item) => item?.seller?.slug).filter(Boolean)).size;
  const currencyTotals = Array.from(subtotalGroups.reduce((map, entry) => {
    map.set(entry.currency, (map.get(entry.currency) || 0) + entry.amount);
    return map;
  }, new Map()));
  const canReview = selectedItems.length > 0 && selectedItems.every(item => item.seller?.slug && item.slug && item.currency && !item.seller?.temporarilyClosed && marketplaceProductAvailable(item) && Number.isFinite(Number(item.price)) && Number(item.price) >= 0 && Number(item.quantity) > 0);
  function proceed() {
    if (!canReview) return;
    const destination = "/marketplace/cart?review=1";
    // Native Next.js category pages still require the existing route handoff.
    if (drawer && window.location.pathname.startsWith("/marketplace/category/")) {
      window.location.assign(destination);
      return;
    }
    if (drawer) onClose?.();
    navigate(destination);
  }
  const allSelected = store.cart.length > 0 && store.cart.every((item) => !excludedSet.has(item.key));
  function setItemChecked(key, checked) {
    setExcluded((current) => checked ? current.filter((id) => id !== key) : [...current.filter((id) => id !== key), key]);
  }
  function clearSelectedCart() {
    if (!store.cart.length || !window.confirm(`Remove all ${store.cart.length} products from your cart?`)) return;
    store.clearCart();
    setExcluded([]);
  }
  function saveSelectedForLater() {
    if (!selectedItems.length) return;
    let saved = 0;
    selectedItems.forEach((item) => {
      if (!store.wishlist.some((savedItem) => savedItem.key === item.key)) {
        store.toggleWishlist(item);
        saved += 1;
      }
      store.removeFromCart(item.key);
    });
    setExcluded([]);
    notify?.(`${selectedItems.length} product${selectedItems.length === 1 ? "" : "s"} moved to saved products${saved ? "" : " (already saved)"}.`);
  }
  const mobileBarRef = useRef(null);
  useEffect(() => {
    if (drawer || requestOpen || !store.cart.length) return;
    const bar = mobileBarRef.current;
    const route = bar?.closest(".svx-cart-route");
    if (!bar || !route) return;
    const measure = () => route.style.setProperty("--c01-mobile-bar-height", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(bar);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      route.style.removeProperty("--c01-mobile-bar-height");
    };
  }, [drawer, requestOpen, store.cart.length]);
  if (requestOpen) {
    return <MarketplaceRequestPanel checkoutSession={checkoutSession} cart={selectedItems} onBack={() => onReviewBack?.()} onClose={onClose} notify={notify} />;
  }
  return (
    <div className={drawer ? "c01-cart c01-drawer" : "c01-cart c01-page"}>
      <main className="c01-main">
      <div className="c01-breadcrumb"><Link to="/marketplace/shop" onClick={onProductNavigate}>Shop</Link><ChevronRight size={16} aria-hidden="true"/><span>Your Cart</span></div>
      <header className="c01-page-heading">
        <div className="c01-page-heading-copy">
          <span className="c01-page-heading-icon"><ShoppingCart size={26} aria-hidden="true" /></span>
          <div><span className="c01-eyebrow">Marketplace / Your cart</span><h2>Your Cart</h2>{!drawer && store.cart.length > 0 && <p>Review your items and choose what to purchase.</p>}</div>
        </div>
        <div className="c01-page-heading-actions">
          {!drawer && store.cart.length > 0 && <>
          <button type="button" className="c01-clear" disabled={!store.cart.length} onClick={clearSelectedCart}><Trash2 size={17} /> Clear cart</button>
          <button type="button" className="c01-save" disabled={!selectedItems.length} onClick={saveSelectedForLater}><Heart size={17} /> Save for later</button>
          </>}
          {drawer && <button type="button" className="c01-close" onClick={onClose} aria-label="Close cart"><X size={20} /></button>}
        </div>
      </header>
      {!store.cart.length ? (
        <div className="c01-empty"><div className="c01-empty-icon"><ShoppingCart size={30} strokeWidth={1.6}/></div><h3>Your cart is empty</h3><p>Find something you love and add it to your cart.</p><button type="button" onClick={onClose}>Continue shopping <ArrowRight size={17} /></button></div>
      ) : (
        <div className="c01-page-columns">
          <section className="c01-sellers" aria-label="Cart products by store">
            <div className="c01-select-all">{drawer ? <span className="c01-drawer-count">{store.cart.length} product{store.cart.length === 1 ? "" : "s"} from {groups.length} store{groups.length === 1 ? "" : "s"}</span> : <><span className="c01-selection-count">{selectedItems.length} of {store.cart.length} products selected</span>{store.cart.length > 1 && <button type="button" className="c01-bulk-select" onClick={() => setExcluded(allSelected ? itemKeys : [])}>{allSelected ? "Deselect all" : "Select all"}</button>}</>}</div>
            {groups.map((group) => {

              
              return (
                <section className="c01-seller-card" key={group.key}>
                  <header className="c01-seller-head">
                    {drawer ? <div className="c01-seller-identity"><span className="c01-store-icon"><Store size={20}/></span><strong>{group.label}</strong></div> : <div className="c01-seller-identity"><span className="c01-store-icon"><Store size={23} /></span><span><strong>{group.label}</strong><small>{group.items.length} product{group.items.length === 1 ? "" : "s"}</small></span></div>}
                    {group.slug ? <Link to={`/marketplace/stores/${encodeURIComponent(group.slug)}`} onClick={onProductNavigate}>Visit store <ArrowRight size={15}/></Link> : null}
                  </header>
                  {group.items.map((item) => {
                    const available = !item.seller?.temporarilyClosed && marketplaceProductAvailable(item);
                    return (
                      <article className="c01-product-line" key={item.key}>
                        <input type="checkbox" checked={!excludedSet.has(item.key)} onChange={(event) => setItemChecked(item.key, event.target.checked)} aria-label={`Select ${item.title}`} />
                        <CartProductIdentity item={item} onClose={onProductNavigate} />
                        <div className="c01-line-quantity"><span className="c01-control-label">Quantity</span><div className="c01-quantity"><button type="button" disabled={item.quantity <= 1} onClick={() => store.updateCartQuantity(item.key, item.quantity - 1)} aria-label={`Reduce ${item.title} quantity`}><Minus size={15}/></button><span>{item.quantity}</span><button type="button" disabled={item.quantity >= 99} onClick={() => store.updateCartQuantity(item.key, item.quantity + 1)} aria-label={`Increase ${item.title} quantity`}><Plus size={15}/></button></div></div>
                        <div className="c01-line-price"><strong>{formatMoney(Number(item.price || 0) * Number(item.quantity || 0), item.currency)}</strong><small>{Number(item.quantity) > 1 ? `${formatMoney(item.price, item.currency)} each` : (available ? "Estimated price" : "Check availability")}</small></div>
                        <button className="c01-remove" type="button" onClick={() => store.removeFromCart(item.key)} aria-label={`Remove ${item.title}`}><Trash2 size={18}/></button>
                      </article>
                    );
                  })}

                </section>
              );
            })}
            {!drawer && <Link className="c01-continue" to="/marketplace/shop"><ArrowLeft size={17} strokeWidth={1.8} aria-hidden="true" /> <span>Continue shopping</span></Link>}
          </section>
          {!drawer && <div className="c01-mobile-summary">
            <details>
              <summary><span>Order summary</span><span>{selectedCount} items <ChevronDown size={16} aria-hidden="true" /></span></summary>
              <div className="c01-mobile-summary-detail">
                {subtotalGroups.map(entry => <div className="c01-order-total-row" key={entry.key}><span>{entry.label}</span><strong>{formatMoney(entry.amount, entry.currency)}</strong></div>)}
                <p className="c01-note">Delivery and final prices are confirmed during order review.</p>
              </div>
            </details>
          </div>}
          <aside className="c01-order-side" aria-label="Order summary">
            <section className="c01-order-summary"><h3>Order summary</h3>
              <div className="c01-order-stat"><span>{selectedSellerCount} stores</span><strong>{selectedCount} items</strong></div>
              {subtotalGroups.map(entry => <div className="c01-order-total-row" key={entry.key}><span>{entry.label}</span><strong>{formatMoney(entry.amount, entry.currency)}</strong></div>)}
              <div className="c01-total"><span>Estimated subtotal</span>{currencyTotals.map(([currency, amount]) => <strong key={currency}>{formatMoney(amount, currency)}</strong>)}</div>
              <p className="c01-note">Delivery and final prices are confirmed during order review.</p>
              {!canReview && selectedItems.length > 0 && <p role="status" className="c01-note">Deselect unavailable items to continue.</p>}
              <div className={drawer ? "c01-drawer-actions" : undefined}>
                {drawer && <button type="button" className="c01-continue-drawer" onClick={onClose}>Continue shopping</button>}
                <button type="button" className="c01-proceed" disabled={!canReview} onClick={proceed}>Proceed to checkout <ArrowRight size={17} aria-hidden="true"/></button>
              </div>
              <small className="c01-order-hint">Order review only. No payment is collected yet.</small>
              {drawer && <a className="c01-full-cart" href="/marketplace/cart" onClick={viewFullCart}>View full cart</a>}
            </section>
          </aside>
          {!drawer && <div className="c01-mobile-checkout" ref={mobileBarRef} aria-label="Checkout">
            <div className="c01-mobile-totals"><span>Estimated subtotal ({selectedCount} items)</span><div>{currencyTotals.length ? currencyTotals.map(([currency, amount]) => <strong key={currency}>{formatMoney(amount, currency)}</strong>) : <strong>—</strong>}</div></div>
            {!canReview && selectedItems.length > 0 && <p role="status" className="c01-mobile-warning">Deselect unavailable items to continue.</p>}
            <button type="button" className="c01-proceed" disabled={!canReview} onClick={proceed}>Proceed to checkout <ArrowRight size={17} aria-hidden="true" /></button>
            <small className="c01-order-hint">Order review only. No payment is collected yet.</small>
          </div>}
        </div>
      )}
      </main>
    </div>
  );
}

function WishlistPanel({
  store,
  onClose,
  notify,
}) {
  return (
    <>
      <header className="svx-marketplace-customer-panel-head">
        <div>
          <span>Saved products</span>

          <h2>
            {store.wishlist.length
              ? `${store.wishlist.length} ${
                  store.wishlist.length === 1
                    ? "product"
                    : "products"
                } saved`
              : "No saved products"}
          </h2>

          {store.wishlist.length ? (
            <p>
              Products you kept for later.
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close saved products"
        >
          <X size={19} />
        </button>
      </header>

      <div className="svx-marketplace-customer-panel-body">
        {!store.wishlist.length ? (
          <EmptyPanel
            icon={Heart}
            title="Save products for later"
            text="Use the heart button on a product to keep it here."
          />
        ) : (
          <div className="svx-marketplace-wishlist-list">
            {store.wishlist.map((item) => {
              const unavailable =
                item.seller.temporarilyClosed ||
                !marketplaceProductAvailable(item);

              const category =
                cleanString(
                  item.category ||
                    item.comparisonCategory,
                );

              return (
                <article
                  key={item.key}
                  className="svx-marketplace-wishlist-row"
                >
                  <Link
                    to={productUrl(item)}
                    className="svx-marketplace-wishlist-image"
                    onClick={onClose}
                    aria-label={`View ${item.title}`}
                  >
                    {item.image?.url ? (
                      <img
                        src={item.image.url}
                        alt={
                          item.image.altText ||
                          item.title
                        }
                      />
                    ) : (
                      <Heart
                        size={26}
                        aria-hidden="true"
                      />
                    )}
                  </Link>

                  <div className="svx-marketplace-wishlist-copy">
                    <div className="svx-marketplace-wishlist-store">
                      <Store size={13} />
                      <span>{item.seller.name}</span>
                    </div>

                    <Link
                      to={productUrl(item)}
                      className="svx-marketplace-wishlist-title"
                      onClick={onClose}
                    >
                      {item.title}
                    </Link>

                    {category ? (
                      <span className="svx-marketplace-wishlist-category">
                        {category}
                      </span>
                    ) : null}

                    <strong className="svx-marketplace-wishlist-price">
                      {formatMoney(
                        item.price,
                        item.currency,
                      )}
                    </strong>

                    <span
                      className={[
                        "svx-marketplace-wishlist-availability",
                        unavailable
                          ? "is-unavailable"
                          : "is-available",
                      ].join(" ")}
                    >
                      {item.seller.temporarilyClosed
                        ? "Store temporarily closed"
                        : !marketplaceProductAvailable(item)
                          ? "Currently unavailable"
                          : "Available"}
                    </span>
                  </div>

                  <div className="svx-marketplace-wishlist-actions">
                    <Link
                      to={productUrl(item)}
                      className="svx-marketplace-wishlist-view"
                      onClick={onClose}
                    >
                      View product
                      <ArrowRight size={16} />
                    </Link>

                    <button
                      type="button"
                      className="svx-marketplace-wishlist-cart"
                      disabled={unavailable}
                      onClick={() => {
                        const result =
                          store.addToCart(item);

                        if (result.ok) {
                          notify(
                            `${item.title} added to cart`,
                          );
                        }
                      }}
                    >
                      <ShoppingCart size={16} />
                      Add to cart
                    </button>

                    <button
                      type="button"
                      className="svx-marketplace-wishlist-remove"
                      onClick={() =>
                        store.removeFromWishlist(
                          item.key,
                        )
                      }
                      aria-label={`Remove ${item.title} from saved products`}
                    >
                      <Trash2 size={15} />
                      Remove
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

export function ComparePanel({
  store,
  onClose,
  notify,
}) {
  const products = store.compare;

  const comparisonFields =
    marketplaceComparisonFields(products);

  const canRank = products.length > 1;

  const lowestPrice = canRank
    ? Math.min(
        ...products.map((item) =>
          Math.max(0, Number(item.price || 0)),
        ),
      )
    : null;

  const comparisonCategory =
    products.length
      ? marketplaceComparisonCategory(products[0])
      : "";

  function productUrl(item) {
    return `/marketplace/${encodeURIComponent(
      item.seller.slug,
    )}/${encodeURIComponent(item.slug)}`;
  }

  function addToCart(item) {
    const result = store.addToCart(item);

    if (!result.ok) {
      notify(
        result.reason === "STORE_CLOSED"
          ? "This store is temporarily closed."
          : "This product is not available.",
        "error",
      );
      return;
    }

    notify(`${item.title} added to cart`);
  }

  function renderValueRow({
    key,
    label,
    value,
    best,
    bestLabel,
  }) {
    return (
      <div
        key={key}
        className="svx-marketplace-compare-table-row"
      >
        <div className="svx-marketplace-compare-table-label">
          {label}
        </div>

        {products.map((item) => {
          const finalValue =
            typeof value === "function"
              ? value(item)
              : value;

          const isBest =
            canRank &&
            typeof best === "function" &&
            best(item);

          return (
            <div
              key={`${key}-${item.key}`}
              className={[
                "svx-marketplace-compare-table-value",
                isBest ? "is-best" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <span>{finalValue}</span>

              {isBest && bestLabel ? (
                <small>{bestLabel}</small>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <>
      <header className="svx-marketplace-customer-panel-head">
        <div>
          <span>Product comparison</span>

          <h2>
            {products.length
              ? `${products.length} of 4 selected`
              : "Nothing selected"}
          </h2>

          {comparisonCategory ? (
            <p className="svx-marketplace-compare-category">
              Compare products from the same category
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close comparison"
        >
          <X size={19} />
        </button>
      </header>

      <div className="svx-marketplace-customer-panel-body">
        {!products.length ? (
          <EmptyPanel
            icon={GitCompareArrows}
            title="Compare similar products"
            text="Choose products from the same category to compare price, stock, delivery, and specifications."
          />
        ) : (
          <div className="svx-marketplace-compare-workspace">
            {products.length === 1 ? (
              <div className="svx-marketplace-compare-guidance">
                <GitCompareArrows size={20} />

                <div>
                  <strong>
                    Add another product to compare
                  </strong>

                  <p>
                    Choose another product from the same
                    category to compare price, stock,
                    delivery, and important details.
                  </p>
                </div>
              </div>
            ) : null}

            <div className="svx-marketplace-compare-mobile">
              {products.map((item, index) => {
                const unavailable =
                  item.seller.temporarilyClosed ||
                  !marketplaceProductAvailable(item);

                const isLowestPrice =
                  canRank &&
                  Number(item.price) === lowestPrice;

                return (
                  <article
                    key={`mobile-${item.key}`}
                    className="svx-marketplace-compare-mobile-card"
                  >
                    <div className="svx-marketplace-compare-mobile-position">
                      <span>Product {index + 1}</span>

                      <button
                        type="button"
                        onClick={() =>
                          store.removeFromCompare(item.key)
                        }
                        aria-label={`Remove ${item.title} from comparison`}
                      >
                        <X size={17} strokeWidth={2} />
                        Remove
                      </button>
                    </div>

                    <div className="svx-marketplace-compare-mobile-product">
                      <Link
                        to={productUrl(item)}
                        className="svx-marketplace-compare-mobile-image"
                        onClick={onClose}
                        aria-label={`View ${item.title}`}
                      >
                        {item.image?.url ? (
                          <img
                            src={
                              item.image.thumbnailUrl ||
                              item.image.url
                            }
                            alt=""
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <span>
                            <Package
                              size={28}
                              strokeWidth={1.7}
                              aria-hidden="true"
                            />
                            <small>Image unavailable</small>
                          </span>
                        )}
                      </Link>

                      <div className="svx-marketplace-compare-mobile-copy">
                        <p>
                          <Store
                            size={14}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                          <span>{item.seller.name}</span>
                        </p>

                        <Link
                          to={productUrl(item)}
                          onClick={onClose}
                        >
                          {item.title}
                        </Link>

                        <strong>
                          {formatMoney(
                            item.price,
                            item.currency,
                          )}
                        </strong>

                        {item.onSale ? (
                          <del>
                            {formatMoney(
                              item.regularPrice,
                              item.currency,
                            )}
                          </del>
                        ) : null}
                      </div>
                    </div>

                    <div className="svx-marketplace-compare-mobile-summary">
                      <div
                        className={
                          isLowestPrice ? "is-best" : ""
                        }
                      >
                        <span>Current price</span>

                        <strong>
                          {formatMoney(
                            item.price,
                            item.currency,
                          )}
                        </strong>

                        {isLowestPrice ? (
                          <small>Lowest price</small>
                        ) : null}
                      </div>

                      <div>
                        <span>Availability</span>
                        <strong>
                          {unavailable ? "Unavailable" : "In stock"}
                        </strong>
                      </div>

                      <div>
                        <span>Pickup</span>

                        <strong>
                          {item.pickupEnabled
                            ? "Available"
                            : "Not available"}
                        </strong>
                      </div>

                      <div>
                        <span>Delivery</span>

                        <strong>
                          {item.deliveryEnabled
                            ? "Available"
                            : "Not available"}
                        </strong>
                      </div>
                    </div>

                    {comparisonFields.length ? (
                      <dl className="svx-marketplace-compare-mobile-details">
                        {comparisonFields.map((field) => (
                          <div key={field.key}>
                            <dt>{field.label}</dt>

                            <dd>
                              {marketplaceFieldValue(
                                item,
                                field,
                              )}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : null}

                    <div className="svx-marketplace-compare-mobile-actions">
                      <Link
                        to={productUrl(item)}
                        onClick={onClose}
                      >
                        View product
                        <ArrowRight
                          size={17}
                          strokeWidth={2}
                        />
                      </Link>

                      <button
                        type="button"
                        disabled={unavailable}
                        onClick={() => addToCart(item)}
                      >
                        <ShoppingCart
                          size={17}
                          strokeWidth={2}
                        />
                        {unavailable
                          ? "Unavailable"
                          : "Add to cart"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="svx-marketplace-compare-table-scroll">
              <div
                className="svx-marketplace-compare-table"
                style={{
                  "--compare-columns": products.length,
                }}
              >
                <div className="svx-marketplace-compare-products-row">
                  <div className="svx-marketplace-compare-table-label is-product-label">
                    Product
                  </div>

                  {products.map((item) => (
                    <article
                      key={item.key}
                      className="svx-marketplace-compare-product"
                    >
                      <button
                        type="button"
                        className="svx-marketplace-compare-remove"
                        onClick={() =>
                          store.removeFromCompare(item.key)
                        }
                        aria-label={`Remove ${item.title} from comparison`}
                      >
                        <X size={15} />
                      </button>

                      <Link
                        to={productUrl(item)}
                        className="svx-marketplace-compare-product-image"
                        aria-label={`View ${item.title}`}
                      >
                        {item.image?.url ? (
                          <img
                            src={item.image.url}
                            alt={
                              item.image.altText ||
                              item.title
                            }
                          />
                        ) : null}
                      </Link>

                      <div className="svx-marketplace-compare-product-copy">
                        <p>
                          <Store size={13} />
                          <span>{item.seller.name}</span>
                        </p>

                        <Link to={productUrl(item)}>
                          {item.title}
                        </Link>

                        <strong>
                          {formatMoney(
                            item.price,
                            item.currency,
                          )}
                        </strong>

                        {item.onSale ? (
                          <del>
                            {formatMoney(
                              item.regularPrice,
                              item.currency,
                            )}
                          </del>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        className="svx-marketplace-compare-cart-button"
                        disabled={
                          item.seller.temporarilyClosed ||
                          !marketplaceProductAvailable(item)
                        }
                        onClick={() => addToCart(item)}
                      >
                        <ShoppingCart size={16} />
                        Add to cart
                      </button>
                    </article>
                  ))}
                </div>

                {renderValueRow({
                  key: "current-price",
                  label: "Current price",
                  value: (item) =>
                    formatMoney(
                      item.price,
                      item.currency,
                    ),
                  best: (item) =>
                    Number(item.price) === lowestPrice,
                  bestLabel: "Lowest",
                })}

                {products.some((item) => item.onSale)
                  ? renderValueRow({
                      key: "normal-price",
                      label: "Normal price",
                      value: (item) =>
                        item.onSale
                          ? formatMoney(
                              item.regularPrice,
                              item.currency,
                            )
                          : "—",
                    })
                  : null}

                {renderValueRow({
                  key: "stock",
                  label: "Availability",
                  value: (item) =>
                    marketplaceProductAvailable(item)
                      ? "In stock"
                      : "Unavailable",
                })}

                {renderValueRow({
                  key: "pickup",
                  label: "Pickup",
                  value: (item) =>
                    item.pickupEnabled ? (
                      <span className="svx-marketplace-compare-yes">
                        <Check size={15} />
                        Available
                      </span>
                    ) : (
                      "Not available"
                    ),
                })}

                {renderValueRow({
                  key: "delivery",
                  label: "Delivery",
                  value: (item) =>
                    item.deliveryEnabled ? (
                      <span className="svx-marketplace-compare-yes">
                        <Check size={15} />
                        Available
                      </span>
                    ) : (
                      "Not available"
                    ),
                })}

                {renderValueRow({
                  key: "store",
                  label: "Store",
                  value: (item) => item.seller.name,
                })}

                {comparisonFields.length ? (
                  <>
                    <div className="svx-marketplace-compare-section-heading">
                      <span>Product details</span>
                    </div>

                    {comparisonFields.map((field) =>
                      renderValueRow({
                        key: field.key,
                        label: field.label,
                        value: (item) =>
                          marketplaceFieldValue(
                            item,
                            field,
                          ),
                      }),
                    )}
                  </>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export default function MarketplaceCustomerPanel({
  open,
  mode,
  store,
  onClose,
  onModeChange,
  notify,
}) {
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);
  const closeTimerRef = useRef(null);
  const panelRef = useRef(null);
  const previousFocusRef = useRef(null);
  useEffect(() => {
    if (open) previousFocusRef.current = document.activeElement;
    else if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus?.({preventScroll:true});
  }, [open]);

  useEffect(() => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    if (open) {
      setRendered(true);
      setVisible(false);

      /*
       * Allow the closed position to be painted before
       * applying the visible state. Two animation frames
       * prevent mobile browsers from skipping the entrance.
       */
      let secondFrame = null;

      const firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });

      return () => {
        window.cancelAnimationFrame(firstFrame);

        if (secondFrame !== null) {
          window.cancelAnimationFrame(secondFrame);
        }
      };
    }

    setVisible(false);

    closeTimerRef.current = window.setTimeout(() => {
      setRendered(false);
      closeTimerRef.current = null;
    }, mode === "cart" ? (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280) : 760);

    return () => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [open, mode]);

  useEffect(() => {
    if (!rendered) return undefined;

    const body = document.body;
    const previousOverflow = body.style.overflow;
    const previousOverscroll =
      body.style.overscrollBehavior;

    body.classList.add(
      "svx-marketplace-customer-open",
    );
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";

    return () => {
      body.classList.remove(
        "svx-marketplace-customer-open",
      );
      body.style.overflow = previousOverflow;
      body.style.overscrollBehavior =
        previousOverscroll;
    };
  }, [rendered]);

  useEffect(() => {
    if (!visible) return undefined;

    const panel = panelRef.current;
    const firstFocusable = panel?.querySelector(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
    );

    firstFocusable?.focus?.({
      preventScroll: true,
    });

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onClose();
        return;
      }

      if (event.key !== "Tab" || !panel) return;

      const focusable = Array.from(
        panel.querySelectorAll(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
        ),
      );

      if (!focusable.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (
        event.shiftKey &&
        document.activeElement === first
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        document.activeElement === last
      ) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [visible, onClose]);

  if (!rendered) return null;

  const activeItems =
    mode === "wishlist"
      ? store.wishlist
      : mode === "compare"
        ? store.compare
        : store.cart;

  const empty = activeItems.length === 0;

  if (mode === "cart") return createPortal(
    <div className={`c01-modal ${visible ? "c01-visible" : "c01-closing"}`} aria-hidden={!visible}>
      <button className="c01-backdrop" type="button" tabIndex={-1} aria-label="Close cart" onClick={onClose}/>
      <aside ref={panelRef} className="c01-sheet" role="dialog" aria-modal="true" aria-label="Shopping cart">
        <CartPanel drawer store={store} onClose={onClose} notify={notify}/>
      </aside>
    </div>, document.body
  );

  return (
    <div
      className={[
        "svx-marketplace-customer-layer",
        visible ? "is-visible" : "is-closing",
        empty ? "is-empty" : "has-items",
        `mode-${mode}`,
      ].join(" ")}
      aria-hidden={!visible}
    >
      <button
        type="button"
        className="svx-marketplace-customer-backdrop"
        onClick={onClose}
        aria-label="Close customer panel"
        tabIndex={visible ? 0 : -1}
      />

      <aside
        ref={panelRef}
        className="svx-marketplace-customer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={
          mode === "wishlist"
            ? "Saved products"
            : mode === "compare"
              ? "Product comparison"
              : "Shopping cart"
        }
      >
        <div
          className="svx-marketplace-customer-drag-handle"
          aria-hidden="true"
        >
          <span />
        </div>

        <nav className="svx-marketplace-customer-tabs" hidden={mode === "cart"}>
          <button
            type="button"
            className={mode === "cart" ? "is-active" : ""}
            onClick={() => onModeChange("cart")}
          >
            <ShoppingCart size={15} />
            Cart
            {store.cartCount ? (
              <b>{store.cartCount}</b>
            ) : null}
          </button>

          <button
            type="button"
            className={
              mode === "wishlist" ? "is-active" : ""
            }
            onClick={() => onModeChange("wishlist")}
          >
            <Heart size={15} />
            Wishlist
            {store.wishlist.length ? (
              <b>{store.wishlist.length}</b>
            ) : null}
          </button>

          <button
            type="button"
            className={
              mode === "compare" ? "is-active" : ""
            }
            onClick={() => onModeChange("compare")}
          >
            <GitCompareArrows size={15} />
            Compare
            {store.compare.length ? (
              <b>{store.compare.length}</b>
            ) : null}
          </button>
        </nav>

        {mode === "wishlist" ? (
          <WishlistPanel
            store={store}
            onClose={onClose}
            notify={notify}
          />
        ) : mode === "compare" ? (
          <ComparePanel
            store={store}
            onClose={onClose}
            notify={notify}
          />
        ) : null}
      </aside>
    </div>
  );
}
