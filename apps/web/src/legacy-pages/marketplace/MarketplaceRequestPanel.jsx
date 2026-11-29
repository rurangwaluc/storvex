import "./MarketplaceRequestPolish.css";
import "./MarketplaceC02.css";
import { requestJournal, verifyRequestReceipt } from "./marketplaceGuestRequestSubmission.mjs";
import {
  AlertCircle,
  UserRound, CreditCard, ChevronRight, ChevronDown, Pencil, Moon, Sun, LockKeyhole, CircleHelp, ReceiptText,
  ArrowLeft,
  Check,
  LoaderCircle,
  Mail,
  MapPin,
  MessageCircle,
  PackageCheck,
  Store,
  Truck,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useQueryClient,
} from "@tanstack/react-query";

import { useTheme } from "../../hooks/useTheme";
import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import {
  getMarketplaceStore,
  reviewMarketplaceRequest,
  submitMarketplaceRequest,
  startMarketplaceBuyerTestCheckout,
  getM6BrowserTestCapability, reviewM6BrowserPickup,
    rollbackM6BrowserPickup, prepareM6BrowserPickup,
} from "../../services/marketplaceApi";
import {
  removeMarketplaceCartKeys,
  readMarketplaceCustomerState,
} from "./marketplaceCustomerStore";
import {
  useMarketplaceCustomerSession,
} from "./MarketplaceCustomerSession";

const CUSTOMER_DETAILS_STORAGE =
  "storvex-marketplace-customer-details-v1";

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
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency: code,
      currencyDisplay: "code",
    })
      .format(amount)
      .replace(/\u00a0/g, " ");
  } catch {
    return `${code} ${amount.toLocaleString()}`;
  }
}

function marketplaceProductPath(item) {
  const storeSlug = cleanString(item?.seller?.slug);
  const productSlug = cleanString(item?.slug);

  if (!storeSlug || !productSlug) {
    return "/marketplace";
  }

  return `/marketplace/${encodeURIComponent(
    storeSlug,
  )}/${encodeURIComponent(productSlug)}`;
}

function requestId() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }

  return [
    "marketplace",
    Date.now(),
    Math.random()
      .toString(16)
      .slice(2),
  ].join("-");
}

function readSavedCustomer() {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    const value = JSON.parse(
      window.localStorage.getItem(
        CUSTOMER_DETAILS_STORAGE,
      ) || "{}",
    );

    return value &&
      typeof value === "object"
      ? value
      : {};
  } catch {
    return {};
  }
}

function saveCustomerDetails(value) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(
    CUSTOMER_DETAILS_STORAGE,
    JSON.stringify({
      customerName:
        cleanString(value.customerName),
      customerPhone:
        cleanString(value.customerPhone),
      customerEmail:
        cleanString(value.customerEmail),
      deliveryArea:
        cleanString(value.deliveryArea),
      deliveryLocality:
        cleanString(value.deliveryLocality),
    }),
  );
}

function groupCartBySeller(cart) {
  const groups = new Map();

  for (const item of cart) {
    const sellerSlug = cleanString(
      item?.seller?.slug,
    );

    if (
      !sellerSlug ||
      !cleanString(item?.slug) ||
      Number(item?.quantity || 0) <= 0 ||
      item?.availability !== "in_stock" ||
      item?.seller?.temporarilyClosed
    ) {
      continue;
    }

    const current = groups.get(
      sellerSlug,
    ) || {
      sellerSlug,
      sellerName:
        cleanString(item?.seller?.name) ||
        "Marketplace store",
      items: [],
      subtotal: 0,
      currency:
        cleanString(item?.currency),
    };

    current.items.push(item);
    current.subtotal +=
      Math.max(
        0,
        Number(item?.price || 0),
      ) *
      Math.max(
        1,
        Number(item?.quantity || 1),
      );

    groups.set(sellerSlug, current);
  }

  return Array.from(groups.values());
}

function defaultFulfilment(store) {
  if (store?.pickupEnabled) {
    return "PICKUP";
  }

  if (store?.deliveryEnabled) {
    return "DELIVERY";
  }

  return "";
}

function emailDeliverySucceeded(
  communication,
) {
  if (!communication?.email) {
    return null;
  }

  return Boolean(
    communication.email?.customer?.sent,
  );
}

function fieldError(error, fallback) {
  return (
    cleanString(error?.message) ||
    cleanString(error?.data?.message) ||
    fallback
  );
}

export function LegacyMarketplaceRequestPanel({
  cart,
  onBack,
  onClose,
  notify,
}) {
  const queryClient = useQueryClient();
  const {isDark, toggleTheme} = useTheme();
  const [editContact, setEditContact] = useState(false);

  const customerSession =
    useMarketplaceCustomerSession();

  const groups = useMemo(
    () => groupCartBySeller(cart),
    [cart],
  );

  const [selectedSellerSlug, setSelectedSellerSlug] =
    useState(
      groups[0]?.sellerSlug || "",
    );

  const selectedGroup =
    groups.find(
      (group) =>
        group.sellerSlug ===
        selectedSellerSlug,
    ) ||
    groups[0] ||
    null;

  const [storeLoading, setStoreLoading] =
    useState(true);

  const [storeError, setStoreError] =
    useState("");

  const [store, setStore] =
    useState(null);

  const savedCustomerRef =
    useRef(readSavedCustomer());

  const [form, setForm] = useState(() => ({
    customerName:
      savedCustomerRef.current
        .customerName || "",
    customerPhone:
      savedCustomerRef.current
        .customerPhone || "",
    customerEmail:
      savedCustomerRef.current
        .customerEmail || "",
    preferredContact: "WHATSAPP",
    fulfilmentMethod: "",
    deliveryAddress: "",
    deliveryArea:
      savedCustomerRef.current
        .deliveryArea ||
      savedCustomerRef.current
        .deliveryDistrict ||
      "",
    deliveryLocality:
      savedCustomerRef.current
        .deliveryLocality ||
      savedCustomerRef.current
        .deliverySector ||
      "",
    customerNote: "",
  }));

  const [clientRequestId, setClientRequestId] =
    useState(requestId);

  const [submitting, setSubmitting] =
    useState(false);

  const [submitError, setSubmitError] =
    useState("");

  const [success, setSuccess] =
    useState(null);

  const [testCheckoutBusy, setTestCheckoutBusy] = useState(false);
  const [testCheckoutError, setTestCheckoutError] = useState("");


  const [serverReview, setServerReview] = useState(null);
  const currentReviewKey = useRef("");

  const sellerCurrency =
    cleanString(
      store?.market?.currencyCode,
    ) ||
    cleanString(
      selectedGroup?.currency,
    );

  const usesDistrictSector =
    store?.market?.locationSchema ===
    "DISTRICT_SECTOR";

  const deliveryAreaLabel =
    usesDistrictSector
      ? "District"
      : "Area / city";

  const deliveryLocalityLabel =
    usesDistrictSector
      ? "Sector"
      : "Locality";

  const deliveryFee =
    form.fulfilmentMethod === "DELIVERY"
      ? Math.max(
          0,
          Number(
            store?.deliveryPolicy
              ?.defaultFee || 0,
          ),
        )
      : 0;

  const estimatedTotal =
    Math.max(
      0,
      Number(
        selectedGroup?.subtotal || 0,
      ),
    ) + deliveryFee;

  // A review is valid only for exactly the current seller, items and form.
  const reviewKey = JSON.stringify({
    sellerSlug: selectedGroup?.sellerSlug || "",
    items: (selectedGroup?.items || []).map(item => ({
      slug: item.slug, quantity: item.quantity,
    })),
    form,
  });
  currentReviewKey.current = reviewKey;
  const acceptedReview = serverReview?.key === reviewKey
    ? serverReview.review : null;

  useEffect(() => {
    const customer =
      customerSession.customer;

    if (!customer?.id) {
      return;
    }

    setForm((current) => ({
      ...current,
      customerName:
        cleanString(customer.name) ||
        current.customerName,
      customerPhone:
        cleanString(customer.phone) ||
        current.customerPhone,
      customerEmail:
        cleanString(customer.email) ||
        current.customerEmail,
    }));
  }, [
    customerSession.customer?.id,
    customerSession.customer?.name,
    customerSession.customer?.phone,
    customerSession.customer?.email,
  ]);

  useEffect(() => {
    if (!groups.length) {
      setSelectedSellerSlug("");
      return;
    }

    const stillExists = groups.some(
      (group) =>
        group.sellerSlug ===
        selectedSellerSlug,
    );

    if (!stillExists) {
      setSelectedSellerSlug(
        groups[0].sellerSlug,
      );
    }
  }, [
    groups,
    selectedSellerSlug,
  ]);

  useEffect(() => {
    if (!selectedGroup?.sellerSlug) {
      setStore(null);
      setStoreLoading(false);
      return undefined;
    }

    let active = true;

    setStoreLoading(true);
    setStoreError("");
    setStore(null);
    setSuccess(null);
    setSubmitError("");
    setClientRequestId(requestId());

    getMarketplaceStore(
      selectedGroup.sellerSlug,
      {
        limit: 1,
      },
    )
      .then((result) => {
        if (!active) return;

        const nextStore =
          result?.store || null;

        if (!nextStore) {
          throw new Error(
            "This store is no longer available.",
          );
        }

        setStore(nextStore);

        const fulfilment =
          defaultFulfilment(nextStore);

        setForm((current) => ({
          ...current,
          preferredContact:
            nextStore.whatsappAvailable ===
              false &&
            nextStore.emailAvailable
              ? "EMAIL"
              : current.preferredContact,
          fulfilmentMethod:
            fulfilment,
        }));
      })
      .catch((error) => {
        if (!active) return;

        setStoreError(
          fieldError(
            error,
            "Store details could not be loaded.",
          ),
        );
      })
      .finally(() => {
        if (active) {
          setStoreLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedGroup?.sellerSlug]);

  function updateField(name, value) {
    setForm((current) => ({
      ...current,
      [name]: value,
    }));

    setSubmitError("");
    setServerReview(null);
  }

  function validate() {
    if (!selectedGroup) {
      return "There are no available products to request.";
    }

    if (!cleanString(form.customerName)) {
      return "Enter your name.";
    }

    if (
      form.preferredContact ===
        "WHATSAPP" &&
      !cleanString(form.customerPhone)
    ) {
      return "Enter your WhatsApp phone number.";
    }

    if (
      form.preferredContact ===
        "EMAIL" &&
      !cleanString(form.customerEmail)
    ) {
      return "Enter your email address.";
    }

    if (!form.fulfilmentMethod) {
      return "Choose pickup or delivery.";
    }

    if (
      form.fulfilmentMethod === "DELIVERY" &&
      usesDistrictSector &&
      !cleanString(form.deliveryArea)
    ) {
      return `Enter the delivery ${deliveryAreaLabel.toLowerCase()}.`;
    }

    if (
      form.fulfilmentMethod ===
        "DELIVERY" &&
      !cleanString(form.deliveryLocality)
    ) {
      return `Enter the delivery ${deliveryLocalityLabel.toLowerCase()}.`;
    }

    if (
      form.fulfilmentMethod ===
        "DELIVERY" &&
      !cleanString(form.deliveryAddress)
    ) {
      return "Enter the delivery address.";
    }

    return "";
  }

  function buildRequestPayload() {
    return {
          storeSlug:
            selectedGroup.sellerSlug,
          clientRequestId,
          preferredContact:
            form.preferredContact,
          fulfilmentMethod:
            form.fulfilmentMethod,
          deliveryCoverage: null,
          paymentMethod:
            "SELLER_APPROVED_OTHER",
          customerName:
            cleanString(
              form.customerName,
            ),
          customerPhone:
            cleanString(
              form.customerPhone,
            ) || null,
          customerEmail:
            cleanString(
              form.customerEmail,
            ) || null,
          deliveryAddress:
            form.fulfilmentMethod ===
            "DELIVERY"
              ? cleanString(
                  form.deliveryAddress,
                )
              : null,
          deliveryArea:
            form.fulfilmentMethod ===
            "DELIVERY"
              ? cleanString(
                  form.deliveryArea,
                ) || null
              : null,
          deliveryLocality:
            form.fulfilmentMethod ===
            "DELIVERY"
              ? cleanString(
                  form.deliveryLocality,
                ) || null
              : null,

          // Legacy Rwanda aliases are no longer sent by
          // the current Marketplace web client.
          deliveryDistrict: null,
          deliverySector: null,
          customerNote:
            cleanString(
              form.customerNote,
            ) || null,
          items:
            selectedGroup.items.map(
              (item) => ({
                productSlug:
                  item.slug,
                quantity:
                  Math.max(
                    1,
                    Number(
                      item.quantity || 1,
                    ),
                  ),
              }),
            ),
      };
  }

  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewFailure, setReviewFailure] = useState("");
  const [reviewRetry, setReviewRetry] = useState(0);
  const canReview = Boolean(!storeLoading && !storeError && store && selectedGroup && !success && !submitting && !validate());
  useEffect(() => {
    let active = true;
    setReviewFailure("");
    if (!canReview || acceptedReview) { setReviewLoading(false); return; }
    setReviewLoading(true);
    const timer = setTimeout(async () => {
      try {
        const requestPayload = buildRequestPayload();
        const response = await reviewMarketplaceRequest(requestPayload);
        const review = response?.review;
        if (!review?.fingerprint ||
            review?.seller?.slug !== selectedGroup.sellerSlug ||
            review?.currency !== sellerCurrency ||
            !Array.isArray(review?.items)) {
          throw new Error("The server could not verify this order review. Please try again.");
        }

        const requestedItems = new Map();
        for (const item of selectedGroup.items) {
          requestedItems.set(item.slug,
            (requestedItems.get(item.slug) || 0) + Number(item.quantity || 1));
        }
        if (review.items.length !== requestedItems.size ||
            review.items.some(item =>
              requestedItems.get(item.productSlug) !== item.quantity)) {
          throw new Error("The verified items differ from your cart. Please review again.");
        }

        if (active && currentReviewKey.current === reviewKey) setServerReview({key: reviewKey, review});
      } catch (error) {
        if (active && currentReviewKey.current === reviewKey) setReviewFailure(fieldError(error, "Order verification failed. Try again."));
      } finally { if (active) setReviewLoading(false); }
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [reviewKey, canReview, reviewRetry, Boolean(acceptedReview), sellerCurrency]);

  async function submit(event) {
    event.preventDefault();

    const validationMessage =
      validate();

    if (submitting || !acceptedReview || reviewLoading) return;
    if (validationMessage) {
      setSubmitError(
        validationMessage,
      );
      return;
    }

    setSubmitting(true);
    setSubmitError("");

    try {
      // All request fields are bound to the same review and submit payload.
      const requestPayload = buildRequestPayload();
      if (!acceptedReview || currentReviewKey.current !== reviewKey) {
        throw new Error("Wait for the current order total to be verified.");
      }

      saveCustomerDetails(form);
      const result = await submitMarketplaceRequest({
        ...requestPayload,
        reviewFingerprint: acceptedReview.fingerprint,
      });

      const request =
        result?.request;

      if (!request?.requestNumber) {
        throw new Error(
          "The order was saved, but its confirmation could not be loaded.",
        );
      }

      // Never clear cart items for an unverified seller response.
      const expectedSellerSlug =
        cleanString(selectedGroup?.sellerSlug).toLowerCase();
      const returnedSellerSlug =
        cleanString(request?.seller?.slug).toLowerCase();

      // A display-name match is not tenant identity verification.
      const sellerIdentityMatches =
        Boolean(expectedSellerSlug) &&
        returnedSellerSlug === expectedSellerSlug;

      if (!sellerIdentityMatches) {
        throw new Error(
          "The request response could not be matched to the selected store. " +
          "Your cart has been preserved. Check your orders before retrying.",
        );
      }

      removeMarketplaceCartKeys(
        selectedGroup.items.map(
          (item) => item.key,
        ),
      );

      if (customerSession.signedIn) {
        await queryClient.invalidateQueries({
          queryKey:
            marketplaceQueryKeys.customerOrders(),
        });
      }

      setSuccess(request);
      setClientRequestId(requestId());

      notify?.(
        `Order request ${request.requestNumber} sent`,
      );

    } catch (error) {
      setServerReview(null);
      const details =
        error?.data?.details;

      if (
        error?.code ===
          "MARKETPLACE_STOCK_CHANGED"
      ) {
        setSubmitError(
          `${fieldError(
            error,
            "Available stock changed.",
          )} Review the product availability and try again.`,
        );
      } else {
        setSubmitError(
          fieldError(
            error,
            "The order could not be sent.",
          ),
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function startTestPayment() {
    // UI does not attest seller eligibility. The restricted backend decides.
    if (process.env.NODE_ENV !== "development" ||
        !customerSession.signedIn || !success?.id || testCheckoutBusy) {
      setTestCheckoutError("TEST checkout is not available for this order.");
      return;
    }
    setTestCheckoutBusy(true);
    setTestCheckoutError("");
    try {
      const response = await startMarketplaceBuyerTestCheckout(success.id);
      if (response?.status !== "PENDING" ||
          response?.paymentVerified !== false ||
          !/^[A-Za-z0-9_-]{1,160}$/.test(String(response?.reference || ""))) {
        throw new Error("The payment was not authorized by the server.");
      }
      const url = new URL(response.checkoutUrl);
      if (url.protocol !== "https:" ||
          url.hostname !== "checkout-v2.dev-flutterwave.com" ||
          url.username || url.password || url.hash ||
          !url.pathname.startsWith("/pay/")) {
        throw new Error("The payment provider returned an invalid checkout destination.");
      }
      // Redirect only on explicit user action, never on API response alone.
      window.location.assign(url.href);
    } catch (error) {
      setTestCheckoutError(error?.code === "MARKETPLACE_TEST_SELLER_SETTLEMENT_PENDING"
        ? "Online TEST payment is waiting for verified seller settlement setup. Check your order status before trying again."
        : fieldError(error,
          "Online TEST checkout is not available. Your saved request is unchanged."));
      setTestCheckoutBusy(false);
    }
  }

  if (success) {
    const remainingGroups =
      groupCartBySeller(
        cart.filter(
          (item) =>
            !selectedGroup?.items.some(
              (submitted) =>
                submitted.key ===
                item.key,
            ),
        ),
      );

    const emailSent =
      emailDeliverySucceeded(
        success.communication,
      );

    const whatsappUrl =
      cleanString(
        success.communication?.whatsappUrl,
      );

    const canContinueInWhatsapp =
      success.preferredContact === "WHATSAPP" &&
      Boolean(whatsappUrl);

    return (
      <>
        <header className="svx-marketplace-customer-panel-head">
          <div>
            <span>Request sent</span>
            <h2>
              {success.requestNumber}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close request"
          >
            <X size={19} />
          </button>
        </header>

        <div className="svx-marketplace-customer-panel-body">
          <div className="svx-marketplace-request-success">
            <Check size={30} />

            <h3>
              Your request reached{" "}
              {success.seller?.name ||
                selectedGroup?.sellerName}
            </h3>

            <p>
              {success.seller?.name ||
                selectedGroup?.sellerName ||
                "The store"}{" "}
              must confirm stock, collection or
              delivery details, and payment before
              this becomes a sale.
            </p>

            <dl>
              <div>
                <dt>Order number</dt>
                <dd>
                  {success.requestNumber}
                </dd>
              </div>

              <div>
                <dt>Total</dt>
                <dd>
                  {formatMoney(
                    success.total,
                    success.currency,
                  )}
                </dd>
              </div>

              <div>
                <dt>Next contact</dt>
                <dd>
                  {success.preferredContact ===
                  "EMAIL"
                    ? emailSent
                      ? "Email sent"
                      : "Request saved. Email delivery needs attention."
                    : canContinueInWhatsapp
                      ? "WhatsApp message ready"
                      : "Request saved"}
                </dd>
              </div>
            </dl>

            {process.env.NODE_ENV === "development" && customerSession.signedIn && success.id ? (
              <div className="svx-marketplace-request-test-checkout" role="group" aria-label="Sandbox checkout">
                <p>Flutterwave TEST checkout. This is not a completed payment. Availability is decided by the server.</p>
                <button type="button"
                  className="svx-marketplace-request-secondary-button"
                  disabled={testCheckoutBusy}
                  onClick={startTestPayment}>
                  {testCheckoutBusy ? "Opening TEST checkout…" : "Pay online (TEST only)"}
                </button>
                {testCheckoutError ? <p role="alert">{testCheckoutError}</p> : null}
              </div>
            ) : null}

            <div className="svx-marketplace-request-success-actions">
              {success.trackingToken ? (
                <a
                  href={`/marketplace/orders/${encodeURIComponent(
                    success.trackingToken,
                  )}`}
                  className="svx-marketplace-request-button"
                >
                  <PackageCheck
                    size={17}
                    aria-hidden="true"
                  />
                  Track this order
                </a>
              ) : null}

              {canContinueInWhatsapp ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="svx-marketplace-request-button"
                >
                  <MessageCircle
                    size={17}
                    aria-hidden="true"
                  />
                  Continue in WhatsApp
                </a>
              ) : null}

              {remainingGroups.length ? (
                <button
                  type="button"
                  className="svx-marketplace-request-secondary-button"
                  onClick={() => {
                    setSuccess(null);
                    setSelectedSellerSlug(
                      remainingGroups[0]
                        .sellerSlug,
                    );
                  }}
                >
                  Request products from next store
                </button>
              ) : (
                <button
                  type="button"
                  className="svx-marketplace-request-secondary-button"
                  onClick={onClose}
                >
                  Done
                </button>
              )}
            </div>
          </div>
        </div>
      </>
    );
  }

  // Presentation only: the existing restricted request/review contract is seller-scoped.
  const count = groups.reduce((n,g) => n + g.items.length, 0);
  const needsContact = !form.customerName || !form.customerPhone || !form.customerEmail;
  const displayContact = editContact || needsContact;
  const ready = !storeLoading && !storeError && store && selectedGroup;
  const totals = acceptedReview || {subtotal:selectedGroup?.subtotal || 0, deliveryFee, total:estimatedTotal};
  function selectStore(group) {
    if (submitting || group.sellerSlug === selectedGroup?.sellerSlug) return;
    setStoreLoading(true); setStore(null); setServerReview(null); setSelectedSellerSlug(group.sellerSlug);
  }
  return (
    <div className="svx-c02-shell">
      <header className="c02-header"><div>
        <a href="/marketplace" aria-label="Storvex marketplace"><img src="/storvex-header-tricolor.png" alt="Storvex" /></a>
        <span className="c02-header-label"><span aria-hidden="true">|</span> Checkout</span>
        <span className="c02-header-spacer" />
        <a className="c02-help" href="https://wa.me/250785587830" target="_blank" rel="noopener noreferrer">Help &amp; support</a>
        <button type="button" className="c02-icon" onClick={toggleTheme} aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}>{isDark ? <Sun size={19}/> : <Moon size={19}/>}</button>
      </div></header>
      <form className="c02-form" onSubmit={event => event.preventDefault()}>
        <nav className="c02-crumb" aria-label="Breadcrumb"><button type="button" onClick={onBack} disabled={submitting}><ArrowLeft size={15}/> Cart</button><ChevronRight size={14}/><span>Checkout</span></nav>
        <h1>Checkout</h1><p className="c02-intro">Confirm your details and choose fulfilment for your order.</p>
        <div className="c02-grid"><main className="c02-main-new">
          <section className="c02-card">
            <div className="c02-title"><UserRound size={20}/><h2>Contact details</h2><button className="c02-secondary" type="button" disabled={submitting} onClick={()=>setEditContact(v=>!v)}><Pencil size={14}/>{displayContact ? "Done" : "Edit"}</button></div>
            <div className="c02-contact">
              {[["customerName","Full name","text","name"],["customerPhone","Phone number","tel","tel"],["customerEmail","Email address","email","email"]].map(([key,label,type,auto])=><label key={key}><span>{label}</span>{displayContact ? <input type={type} autoComplete={auto} value={form[key]} onChange={e=>updateField(key,e.target.value)} disabled={submitting}/> : <strong>{form[key] || "Not provided"}</strong>}</label>)}
            </div>
          </section>
          <section className="c02-card">
            <div className="c02-title"><PackageCheck size={21}/><h2>Your order</h2><small>{groups.length} {groups.length===1?"store":"stores"} / {count} products</small></div>
            {groups.length>1 && <p className="c02-notice">Pricing and fulfilment are currently checked one store at a time. Multi-store payment is not available yet.</p>}
            {groups.map(group=>{const active=group.sellerSlug===selectedGroup?.sellerSlug;return <article className="c02-seller" key={group.sellerSlug}>
              <div className="c02-seller-head"><Store size={18}/><strong>{group.sellerName}</strong><small>{group.items.length} {group.items.length===1?"product":"products"}</small>{groups.length>1 && <button type="button" className="c02-secondary" aria-pressed={active} disabled={submitting} onClick={()=>selectStore(group)}>{active?"Selected":"Select store"}</button>}</div>
              <div className="c02-seller-body"><div className="c02-items">{group.items.map(item=>{const line=active?acceptedReview?.items?.find(x=>x.productSlug===item.slug):null;const q=Number(item.quantity||1);return <div className="c02-item" key={item.key}><a href={marketplaceProductPath(item)} className="c02-image">{item.image?.url?<img src={item.image.url} alt={item.image.altText||item.title}/>:<PackageCheck size={20}/>}</a><div><a href={marketplaceProductPath(item)}>{item.title}</a><small>Qty: {q}</small></div><strong>{formatMoney(line?line.lineTotal:Number(item.price||0)*q,line?acceptedReview.currency:item.currency)}</strong></div>})}</div>
              <div className="c02-fulfilment"><h3>Fulfilment</h3>{!active?<p>Select this store to choose fulfilment.</p>:storeLoading?<div className="c02-skeleton" role="status" aria-label="Loading fulfilment options"/>:storeError?<p role="alert">{storeError}</p>:store?<>{[["PICKUP","Store pickup",store.pickupEnabled,PackageCheck],["DELIVERY","Delivery",store.deliveryEnabled,Truck]].filter(x=>x[2]).map(([value,label,,Icon])=><label className="c02-choice" key={value}><input type="radio" name="fulfilmentMethod" checked={form.fulfilmentMethod===value} onChange={()=>updateField("fulfilmentMethod",value)} disabled={submitting}/><Icon size={18}/><span><strong>{label}</strong><small>{value==="PICKUP"?"Collect at the store":"Deliver to your address"}</small></span></label>)}{!store.pickupEnabled&&!store.deliveryEnabled&&<p>No fulfilment options available.</p>}</>:null}</div></div>
            </article>})}
            {!groups.length&&<p>No available products selected. <button type="button" className="c02-secondary" onClick={onBack}>Back to cart</button></p>}
          </section>
          {ready && form.fulfilmentMethod==="DELIVERY" && <section className="c02-card"><div className="c02-title"><MapPin size={20}/><h2>Delivery address</h2></div><div className="c02-address"><label><span>{deliveryAreaLabel}</span><input value={form.deliveryArea} onChange={e=>updateField("deliveryArea",e.target.value)} required={usesDistrictSector} autoComplete="address-level2" disabled={submitting}/></label><label><span>{deliveryLocalityLabel}</span><input value={form.deliveryLocality} onChange={e=>updateField("deliveryLocality",e.target.value)} required autoComplete="address-level3" disabled={submitting}/></label><label className="c02-address-full"><span>Address</span><input value={form.deliveryAddress} onChange={e=>updateField("deliveryAddress",e.target.value)} required autoComplete="street-address" placeholder="Road, building or landmark" disabled={submitting}/></label></div></section>}
          <section className="c02-card c02-payment-new">
            <div className="c02-title"><CreditCard size={20}/><h2>Payment method</h2></div>
            <div className="c02-provider-new c02-provider-current" aria-disabled="true">
              <span className="c02-provider-mark c02-flw-mark" aria-hidden="true">flutterwave</span>
              <div><strong>Pay with Flutterwave</strong><small>Online payment is not available yet.</small></div>
              <span className="c02-provider-status">Unavailable</span>
            </div>
            <p className="c02-provider-caption">Upcoming direct payment integrations</p>
            <div className="c02-provider-grid">
              {[{name:"MTN MoMo",mark:"MoMo",style:"c02-momo-mark"},{name:"Airtel Money",mark:"airtel money",style:"c02-airtel-mark"}].map(provider=><div key={provider.name} className="c02-provider-future" aria-disabled="true"><span aria-hidden="true" className={`c02-provider-mark ${provider.style}`}>{provider.mark}</span><strong>{provider.name}</strong><small>Coming soon</small></div>)}
            </div>
          </section>
          {ready && <details className="c02-card c02-note"><summary>Order instructions (optional)</summary><label><span>Note to store</span><textarea rows={2} value={form.customerNote} onChange={e=>updateField("customerNote",e.target.value)} disabled={submitting}/></label></details>}
        </main><section className="c02-card c02-summary-new" role="complementary" aria-label="Order summary"><div className="c02-title"><h2>Order summary</h2></div><p>{groups.length} {groups.length===1?"store":"stores"} / {count} products</p>
          {groups.map(group=><div className="c02-summary-store" key={group.sellerSlug}><strong>{group.sellerName}</strong>{group.items.map(item=>{const line=group.sellerSlug===selectedGroup?.sellerSlug?acceptedReview?.items?.find(x=>x.productSlug===item.slug):null;return <div className="c02-money-row" key={item.key}><span>{item.title} × {item.quantity}</span><b>{formatMoney(line?line.lineTotal:Number(item.price||0)*Number(item.quantity||1),line?acceptedReview.currency:item.currency)}</b></div>})}</div>)}
          {ready&&<><p className="c02-notice">{groups.length>1?`Current order: ${selectedGroup.sellerName}`:"Current order"}</p><div className="c02-money-row"><span>Items subtotal</span><b>{formatMoney(totals.subtotal,sellerCurrency)}</b></div><div className="c02-money-row"><span>Delivery</span><b>{formatMoney(totals.deliveryFee,sellerCurrency)}</b></div><div className="c02-money-row c02-total"><strong>{acceptedReview?"Validated subtotal and delivery":"Estimated total"}</strong><strong>{formatMoney(totals.total,sellerCurrency)}</strong></div>{acceptedReview&&<p role="status">{acceptedReview.deliveryNotice} {acceptedReview.cancellationNotice}</p>}</>}
          {reviewLoading && <p role="status">Checking stock, prices and delivery…</p>}
          {reviewFailure && <div role="alert"><p className="c02-error">{reviewFailure}</p><button type="button" className="c02-secondary" onClick={()=>setReviewRetry(n=>n+1)}>Retry verification</button></div>}
          {submitError&&<p className="c02-error" role="alert">{submitError}</p>}
          <div className="c02-action"><button className="c02-primary" type="button" disabled aria-describedby="c02-payment-unavailable">Pay now<ChevronRight size={19}/></button><small id="c02-payment-unavailable" role="status">Online payment is not available yet. No order or payment will be submitted.</small></div>
        </section></div>
      </form>
    </div>
  );
}

// Unified presentation and read-only seller quotes. No purchase authority is inferred from a quote.

const C02_REFERENCE_MARKS = ["data:image/png;base64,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", "data:image/png;base64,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", "data:image/png;base64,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"];
// Rwanda province/district names: https://en.wikipedia.org/wiki/Districts_of_Rwanda
const C02_RW_DISTRICTS = {
  'City of Kigali':['Gasabo','Kicukiro','Nyarugenge'],
  'Eastern Province':['Bugesera','Gatsibo','Kayonza','Kirehe','Ngoma','Nyagatare','Rwamagana'],
  'Northern Province':['Burera','Gakenke','Gicumbi','Musanze','Rulindo'],
  'Southern Province':['Gisagara','Huye','Kamonyi','Muhanga','Nyamagabe','Nyanza','Nyaruguru','Ruhango'],
  'Western Province':['Karongi','Ngororero','Nyabihu','Nyamasheke','Rubavu','Rusizi','Rutsiro']
};
function C02LocationPicker({label,value,options,onChange,disabled=false}) {
  const [open,setOpen]=useState(false);
  const [search,setSearch]=useState('');
  return <div className="c02-location-picker"><span className="c02-location-label">{label}</span><button type="button" className="c02-location-trigger" disabled={disabled} aria-label={label+': '+(value||'Select')} aria-expanded={open&&!disabled} onClick={()=>{setSearch('');setOpen(!open)}}>{value||'Select '+label.toLowerCase()}<ChevronDown size={16}/></button>{open&&!disabled&&<div className="c02-location-menu" onKeyDown={e=>{if(e.key==='Escape')setOpen(false)}}><input autoFocus aria-label={'Search '+label} placeholder="Search..." value={search} onChange={e=>setSearch(e.target.value)}/><div className="c02-location-results">{options.filter(x=>x.toLowerCase().includes(search.toLowerCase())).map(x=><button type="button" key={x} aria-pressed={value===x} onClick={()=>{onChange(x);setOpen(false)}}>{x}</button>)}{!options.some(x=>x.toLowerCase().includes(search.toLowerCase()))&&<small>No results</small>}</div></div>}</div>;
}
export default function MarketplaceRequestPanel({cart = [], onBack, checkoutSession}) {
  const {isDark,toggleTheme}=useTheme();
  const session=checkoutSession;
  const groups=useMemo(()=>groupCartBySeller(cart),[cart]);
  const [contact,setContact]=useState(()=>({customerName:session.customer?.name||"",customerPhone:session.customer?.phone||"",customerEmail:session.customer?.email||""}));
  const [editing,setEditing]=useState(false);
  const [stores,setStores]=useState({});
  const [choices,setChoices]=useState({});
  const [quotes,setQuotes]=useState({});
  const [retry,setRetry]=useState(0);
  const [address,setAddress]=useState({deliveryArea:'',deliveryLocality:'',deliveryAddress:''});
  const [addressDraft,setAddressDraft]=useState(null);
  const [mobileSummary,setMobileSummary]=useState(false);
  const [m6Capability,setM6Capability]=useState(null);
  const [m6State,setM6State]=useState(null);
  const [requestMode,setRequestMode]=useState(false);
  const [requestBusy,setRequestBusy]=useState(false);
  const [requestError,setRequestError]=useState('');
  const [requestReceipts,setRequestReceipts]=useState([]);
  const requestBusyRef=useRef(false);
  const latestRequestContext=useRef(null);
  const m6Busy=useRef(false);
  useEffect(()=>{
    let active=true;setM6Capability(null);
    if(typeof window!=="undefined"&&["localhost","127.0.0.1","[::1]"].includes(window.location.hostname)&&session.customer?.id){
      getM6BrowserTestCapability().then(v=>{if(active&&(v?.mode==="ROLLBACK_ONLY"||
      (v?.mode==="PURCHASE_TEST"&&
       process.env.NEXT_PUBLIC_STORVEX_M6_PURCHASE_TEST==="true"))&&
       v.providerCheckoutAuthorized===false)setM6Capability(session.customer.id);}).catch(()=>{});
    }
    return()=>{active=false;};
  },[session.customer?.id]);
  useEffect(()=>{
    const shell=document.querySelector('.svx-c02-shell.c02-reference');
    const action=shell?.querySelector('.c02-summary-new > .c02-action');
    if(!shell||!action||typeof ResizeObserver==='undefined')return;
    const route=shell.closest('.svx-cart-route');
    const measure=()=>{
      const height=`${Math.ceil(action.getBoundingClientRect().height)}px`;
      shell.style.setProperty('--c02-action-height',height);
      route?.style.setProperty('--c02-action-height',height);
    };
    const observer=new ResizeObserver(measure);
    observer.observe(action);measure();
    return()=>{observer.disconnect();shell.style.removeProperty('--c02-action-height');route?.style.removeProperty('--c02-action-height');};
  },[]);
  const draftProvince=Object.keys(C02_RW_DISTRICTS).find(k=>C02_RW_DISTRICTS[k].includes(addressDraft?.deliveryArea))||addressDraft?.province||'';
  const addressReady=Object.values(address).every(v=>cleanString(v));
  const addressFields=[['deliveryArea','District / area','address-level2'],['deliveryLocality','Sector / locality','address-level3'],['deliveryAddress','Street address or landmark','street-address']];
  function commitAddress(){
    if(!addressDraft || !addressFields.every(([k])=>cleanString(addressDraft[k])))return;
    setAddress(Object.fromEntries(addressFields.map(([k])=>[k,cleanString(addressDraft[k])])));
    setAddressDraft(null);
  }
  useEffect(()=>{setAddress({deliveryArea:'',deliveryLocality:'',deliveryAddress:''});setAddressDraft(null);},[session.customer?.id]);

  const [note,setNote]=useState('');
  const groupKey=JSON.stringify(groups.map(g=>g.sellerSlug));
  useEffect(()=>{
    const media=window.matchMedia('(max-width: 760px)');
    const reset=()=>{if(media.matches)setMobileSummary(false);};
    reset();media.addEventListener('change',reset);
    return()=>media.removeEventListener('change',reset);
  },[groupKey]);
  useEffect(()=>{const c=session.customer;if(c?.id)setContact(old=>({...old,customerName:c.name||old.customerName,customerPhone:c.phone||old.customerPhone,customerEmail:c.email||old.customerEmail}));},[session.customer?.id,session.customer?.name,session.customer?.phone,session.customer?.email]);
  useEffect(()=>{let live=true;setStores({});for(const slug of JSON.parse(groupKey)){getMarketplaceStore(slug,{limit:1}).then(r=>{if(!r?.store)throw Error('Store unavailable');if(live){setStores(s=>({...s,[slug]:{store:r.store}}));setChoices(s=>({...s,[slug]:s[slug]||defaultFulfilment(r.store)}));}}).catch(e=>{if(live)setStores(s=>({...s,[slug]:{error:fieldError(e,'Store unavailable')}}));});}return()=>{live=false;};},[groupKey,retry]);
  const inputs=groups.map(g=>({slug:g.sellerSlug,items:g.items.map(i=>({productSlug:i.slug,quantity:Number(i.quantity)})),currency:g.currency,method:choices[g.sellerSlug]||'',store:stores[g.sellerSlug]?.store||null}));
  const quoteKey=JSON.stringify({inputs,contact,address,note,signedIn:!!session.signedIn});
  useEffect(()=>{let live=true;setQuotes({});const data=JSON.parse(quoteKey);const timer=setTimeout(()=>{for(const g of data.inputs){if(!g.store||!g.method||!data.contact.customerName||!data.contact.customerPhone||(data.signedIn&&!data.contact.customerEmail)||(data.contact.customerEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.contact.customerEmail)))continue;if(g.method==='DELIVERY'&&(!data.address.deliveryArea||!data.address.deliveryLocality||!data.address.deliveryAddress))continue;const key=requestId();const payload={storeSlug:g.slug,clientRequestId:key,preferredContact:'WHATSAPP',paymentMethod:'SELLER_APPROVED_OTHER',fulfilmentMethod:g.method,deliveryCoverage:null,customerName:data.contact.customerName,customerPhone:data.contact.customerPhone,customerEmail:data.contact.customerEmail,customerNote:data.note||null,deliveryArea:g.method==='DELIVERY'?data.address.deliveryArea:null,deliveryLocality:g.method==='DELIVERY'?data.address.deliveryLocality:null,deliveryAddress:g.method==='DELIVERY'?data.address.deliveryAddress:null,deliveryDistrict:null,deliverySector:null,items:g.items};reviewMarketplaceRequest(payload).then(r=>{const q=r?.review;const expected=new Map();for(const i of g.items)expected.set(i.productSlug,(expected.get(i.productSlug)||0)+i.quantity);if(!q?.fingerprint||q.seller?.slug!==g.slug||q.currency!==g.currency||!Array.isArray(q.items)||q.items.length!==expected.size||q.items.some(i=>expected.get(i.productSlug)!==i.quantity)||![q.subtotal,q.deliveryFee,q.total].every(v=>Number.isFinite(Number(v))&&Number(v)>=0)||Number(q.subtotal)+Number(q.deliveryFee)!==Number(q.total))throw Error('Order verification failed');if(live)setQuotes(s=>({...s,[g.slug]:{key:quoteKey,quote:q,payload}}));}).catch(e=>{if(live)setQuotes(s=>({...s,[g.slug]:{key:quoteKey,error:fieldError(e,'Order verification failed')}}));});}},350);return()=>{live=false;clearTimeout(timer);};},[quoteKey,retry]);
  const quote=g=>quotes[g.sellerSlug]?.key===quoteKey?quotes[g.sellerSlug]?.quote:null;
  const count=groups.reduce((n,g)=>n+g.items.length,0);
  const currencies=[...new Set(groups.map(g=>g.currency))];
  const complete=groups.length>0&&groups.every(g=>quote(g));
  const excluded=cart.length-count;
  const delivery=groups.some(g=>choices[g.sellerSlug]==='DELIVERY');
  const edit=editing||!contact.customerName||!contact.customerPhone||(!!session.signedIn&&!contact.customerEmail);
  const m6Mode=!!session.customer?.id&&m6Capability===session.customer.id;
  const buyerKey=session.signedIn?session.customer?.id:null;
  latestRequestContext.current={quoteKey,buyerKey};
  async function sendSellerRequests(){
    if(requestBusyRef.current||!requestMode||!complete||excluded||!groups.length||session.checking||m6Busy.current)return;
    if(session.signedIn&&!buyerKey)return;
    const plans=groups.map(g=>({group:g,entry:quotes[g.sellerSlug]}));
    const context={quoteKey,buyerKey};
    const sameContext=()=>latestRequestContext.current?.quoteKey===context.quoteKey&&latestRequestContext.current?.buyerKey===context.buyerKey;
    requestBusyRef.current=true;setRequestBusy(true);setRequestError('');
    try{
      for(const {group,entry} of plans){
        if(!sameContext())throw Error('Checkout details changed. Review before sending another request.');
        if(!entry?.payload||entry.key!==context.quoteKey)throw Error('Review the current order total first.');
        if(requestReceipts.some(r=>r.slug===group.sellerSlug))continue;
        const payload={...entry.payload,reviewFingerprint:entry.quote.fingerprint};
        const journal=await requestJournal(window.sessionStorage,window.crypto,group.sellerSlug,context.buyerKey,payload);
        if(!sameContext())throw Error('Checkout details changed. Review before sending another request.');
        const response=await submitMarketplaceRequest({...payload,clientRequestId:journal.id});
        const receipt=verifyRequestReceipt(response,entry.quote,payload);
        // Keep cart and journal until the buyer explicitly acknowledges the confirmed request.
        setRequestReceipts(old=>[...old.filter(r=>r.slug!==group.sellerSlug),{...receipt,slug:group.sellerSlug,items:group.items.map(i=>({key:i.key,quantity:i.quantity})),journal}]);
      }
    }catch(error){setRequestError(fieldError(error,'Request not confirmed. Retry with the same details.'));}
    finally{requestBusyRef.current=false;setRequestBusy(false);}
  }
  function acknowledgeRequests(){
    if(requestBusyRef.current||!requestReceipts.length)return;
    // Do not clear quantities that have changed in another tab.
    const current=readMarketplaceCustomerState().cart;
    const items=requestReceipts.flatMap(r=>r.items);
    if(items.some(i=>!current.some(c=>c.key===i.key&&Number(c.quantity)===Number(i.quantity)))){
      setRequestError('Cart changed. Keep your tracking links and review the cart manually.');return;
    }
    removeMarketplaceCartKeys(items.map(i=>i.key));
    for(const r of requestReceipts){if(window.sessionStorage.getItem(r.journal.key)===r.journal.raw)window.sessionStorage.removeItem(r.journal.key);}
    onBack?.();
  }
  const m6Key=JSON.stringify([session.customer?.id,quoteKey]);
  const m6Current=m6State?.key===m6Key?m6State:null;
  const m6Ready=m6Mode&&groups.length===1&&excluded===0&&inputs[0]?.store?.pickupEnabled&&inputs[0]?.method==="PICKUP"&&inputs[0]?.currency==="RWF"&&!cleanString(note)&&!editing;
  const m6PurchaseMode=m6Mode&&
    process.env.NEXT_PUBLIC_STORVEX_M6_PURCHASE_TEST==="true"&&
    typeof window!=="undefined"&&
    ["localhost","127.0.0.1"].includes(window.location.hostname)&&
    window.location.port==="3001";


  
function isM6TrustedCheckoutUrl(value) {
  try {
    if (typeof value !== "string" ||
        value.length > 2048) return false;

    return /^https:\/\/(?:checkout[.]flutterwave[.]com\/v3\/hosted\/pay\/|checkout-v2[.]dev-flutterwave[.]com\/(?:pay|v3\/hosted\/pay)\/)[A-Za-z0-9_-]+\/?$/.test(value);
  } catch {
    return false;
  }
}

async function runM6Purchase(){
    if(!m6PurchaseMode||!m6Ready||!complete||m6Busy.current)return;

    m6Busy.current=true;

    const key=m6Key;
    const storageKey="storvex-m6-purchase-v1:"+session.customer.id;

    const signature=JSON.stringify([
      inputs[0].slug,
      inputs[0].items,
      "PICKUP"
    ]);

    let progress=null;

    try{
      const saved=sessionStorage.getItem(storageKey);

      if(saved){
        progress=JSON.parse(saved);

        if(progress.signature!==signature)
          throw new Error(
            "Resolve the existing TEST purchase before starting another."
          );
      }

      if(!progress){
        progress={
          signature,
          payload:{
            storeSlug:inputs[0].slug,
            items:inputs[0].items,
            fulfilmentMethod:"PICKUP",
            clientRequestId:requestId()
          }
        };

        sessionStorage.setItem(
          storageKey,JSON.stringify(progress)
        );
      }

      setM6State({
        key,busy:true,
        payload:progress.payload
      });

      if(!progress.review){
        const review=await reviewM6BrowserPickup(progress.payload);
        const expected=quote(groups[0]);

        if(
          review?.providerCheckoutAuthorized!==false||
          review.currency!=="RWF"||
          !Number.isSafeInteger(review.total)||
          review.total<=0||
          review.total!==Number(expected?.total)||
          review.deliveryFee!==0||
          review.subtotal!==review.total||
          !review.branch?.name||
          !/^[a-f0-9]{64}$/.test(review.reviewFingerprint||"")||
          !Array.isArray(review.items)||
          review.items.length!==progress.payload.items.length||
          review.items.some(i=>
            !progress.payload.items.some(p=>
              p.productSlug===i.productSlug&&
              p.quantity===i.quantity
            )||
            !Number.isSafeInteger(i.unitPrice)||
            i.unitPrice*i.quantity!==i.lineTotal
          )||
          review.items.reduce((n,i)=>n+i.lineTotal,0)!==review.total
        ) throw new Error("Order verification failed.");

        progress.review=review;

        sessionStorage.setItem(
          storageKey,JSON.stringify(progress)
        );
      }

      if(progress.review.total!==Number(quote(groups[0])?.total))
        throw new Error("Order total changed.");

      if(!progress.orderId){
        const prepared=await prepareM6BrowserPickup({
          ...progress.payload,
          reviewFingerprint:progress.review.reviewFingerprint
        });

        if(
          !/^[A-Za-z0-9_-]{1,160}$/.test(prepared?.orderId||"")||
          prepared.currency!=="RWF"||
          Number(prepared.total)!==progress.review.total||
          prepared.providerCheckoutAuthorized!==false||
          prepared.payoutAuthorized!==false||
          prepared.financialReleaseAuthorized!==false
        ) throw new Error("Order preparation could not be verified.");

        progress.orderId=prepared.orderId;

        sessionStorage.setItem(
          storageKey,JSON.stringify(progress)
        );
      }

      const payment=await startMarketplaceBuyerTestCheckout(
        progress.orderId
      );

      if(
        payment?.status!=="PENDING"||
        payment.paymentVerified!==false||
        payment.currency!=="RWF"||
        Number(payment.amount)!==progress.review.total||
        !/^svx_test_[a-f0-9]{56}$/.test(payment.reference||"")||
        typeof payment.checkoutUrl!=="string"
      ) throw new Error("Payment initiation could not be verified.");

      const url=new URL(payment.checkoutUrl);

      const allowedPath=new RegExp(
        "^/v3/hosted/pay/[A-Za-z0-9_-]+/?$"
      );

      if(!isM6TrustedCheckoutUrl(payment.checkoutUrl)) throw new Error("Payment provider address rejected.");

      progress.reference=payment.reference;

      sessionStorage.setItem(
        storageKey,JSON.stringify(progress)
      );

      window.location.assign(url.href);

    }catch(error){
      setM6State({
        key,busy:false,
        payload:progress?.payload,
        review:progress?.review,
        error:progress?.orderId
          ?"Payment could not be opened. Retry this existing purchase."
          :(error?.code||fieldError(error,"TEST checkout failed"))
      });
    }finally{
      m6Busy.current=false;
    }
  }

  async function runM6(){
    if(!m6Ready||m6Busy.current||m6Current?.result)return;

    if(m6PurchaseMode){
      await runM6Purchase();
      return;
    }
    m6Busy.current=true;
    const key=m6Key, prior=m6Current?.review;
    const payload=m6Current?.payload||{storeSlug:inputs[0].slug,items:inputs[0].items,fulfilmentMethod:"PICKUP",clientRequestId:requestId()};
    setM6State({key,payload,review:prior,busy:true});
    try{
      if(!prior){
        const review=await reviewM6BrowserPickup(payload);
        if(review?.providerCheckoutAuthorized!==false||review.currency!=="RWF"||!Number.isSafeInteger(review.total)||review.total<=0||review.deliveryFee!==0||review.subtotal!==review.total||!review.branch?.name||!/^[a-f0-9]{64}$/.test(review.reviewFingerprint||"")||!Array.isArray(review.items)||review.items.length!==payload.items.length||review.items.some(i=>!payload.items.some(p=>p.productSlug===i.productSlug&&p.quantity===i.quantity)||!Number.isSafeInteger(i.unitPrice)||i.unitPrice*i.quantity!==i.lineTotal)||review.items.reduce((n,i)=>n+i.lineTotal,0)!==review.total)throw new Error("Invalid TEST review response");
        setM6State({key,payload,review});
      }else{
        const result=await rollbackM6BrowserPickup({...payload,reviewFingerprint:prior.reviewFingerprint});
        if(result?.mode!=="ROLLBACK_ONLY"||result.rollbackVerified!==true||result.orderAbsent!==true||result.reservationsAbsent!==true||result.inventoryRestored!==true||result.currency!==prior.currency||result.total!==prior.total||result.providerCheckoutAuthorized!==false||result.payoutAuthorized!==false||result.financialReleaseAuthorized!==false)throw new Error("Rollback acceptance was not verified");
        setM6State({key,payload,review:prior,result});
      }
    }catch(error){setM6State(old=>({
      ...old,key,busy:false,
      error:error?.code||fieldError(error,"TEST checkout failed")
    }));}
    finally{m6Busy.current=false;}
  }
  const amount=(g,i)=>{const q=quote(g);const l=q?.items.find(x=>x.productSlug===i.slug);return formatMoney(l?Number(l.unitPrice)*Number(i.quantity):Number(i.price||0)*Number(i.quantity),g.currency);};
  const summaryTotals=currencies.map(currency=>{const gs=groups.filter(g=>g.currency===currency);return {currency,subtotal:gs.reduce((n,g)=>n+Number(quote(g)?.subtotal??g.subtotal),0),total:gs.reduce((n,g)=>n+Number(quote(g)?.total??g.subtotal),0),ready:gs.every(g=>quote(g))};});
  return <div className="svx-c02-shell c02-reference"><header className="c02-header"><div><a href="/marketplace" aria-label="Storvex marketplace"><img src="/storvex-header-tricolor.png" alt="Storvex"/></a><span className="c02-header-label"><LockKeyhole size={16}/> Checkout</span><span className="c02-header-spacer"/><a className="c02-help" href="https://wa.me/250785587830" target="_blank" rel="noopener noreferrer"><CircleHelp size={16}/> Help &amp; support</a><button type="button" className="c02-icon" onClick={toggleTheme} aria-label="Switch color theme">{isDark?<Sun size={19}/>:<Moon size={19}/>}</button>{session.customer?.id && <span className="c02-account-avatar" aria-label="Signed-in customer">{String(contact.customerName||contact.customerEmail||"Customer").trim().split(/\s+/).slice(0,2).map(x=>x[0]?.toUpperCase()).join("")}</span>}</div></header>
  <form className="c02-form" onSubmit={e=>e.preventDefault()}><nav className="c02-crumb"><button type="button" disabled={requestBusy} onClick={onBack}><ArrowLeft size={15}/> Cart</button><ChevronRight size={14}/> Checkout</nav><h1>Checkout</h1><p className="c02-intro">Confirm your details and choose fulfilment for your order.</p>{!session.signedIn&&<div className="c02-guest-note"><span>Continue as a guest. No account is required to send an order request.</span><a href="/marketplace/account/sign-in?returnTo=%2Fmarketplace%2Fcart%3Freview%3D1">Sign in (optional)</a></div>}<div className="c02-grid"><main className="c02-main-new" inert={requestBusy||requestReceipts.length>0?true:undefined}>
  <section className="c02-card"><div className="c02-title"><UserRound size={22}/><h2>Contact details</h2><button type="button" className="c02-secondary" onClick={()=>setEditing(!editing)}><Pencil size={14}/>{edit?'Done':'Edit'}</button></div><div className="c02-contact">{[['customerName','Full name','text','name'],['customerPhone','Phone number','tel','tel'],['customerEmail',session.signedIn?'Email address':'Email address (optional)','email','email']].map(([k,label,type,auto])=><label key={k}><span>{label}</span>{edit?<input type={type} autoComplete={auto} value={contact[k]||''} onChange={e=>setContact(s=>({...s,[k]:e.target.value}))}/>:<strong>{contact[k]||"Not provided"}</strong>}</label>)}</div></section>
  <section className="c02-card"><div className="c02-title"><PackageCheck size={22}/><h2>Your order</h2><small>({groups.length} {groups.length===1?'store':'stores'} / {count} {count===1?'item':'items'})</small></div>{excluded>0&&<p className="c02-error" role="alert">Some selected products are unavailable. Return to cart to review them.</p>}{groups.map(g=><article className="c02-seller" key={g.sellerSlug}><div className="c02-seller-head"><Store size={19}/><strong>{g.sellerName}</strong><small>({g.items.length} {g.items.length===1?'item':'items'})</small></div><div className="c02-seller-body"><div className="c02-items">{g.items.map(i=><div className="c02-item" key={i.key}><a className="c02-image" href={marketplaceProductPath(i)}>{i.image?.url?<img src={i.image.url} alt=""/>:<PackageCheck size={20}/>}</a><div><a href={marketplaceProductPath(i)}>{i.title}</a>{i.category&&<small>{i.category}</small>}{quote(g)&&<small className="c02-stock">In stock</small>}</div><span className="c02-item-qty">Qty: {i.quantity}</span><strong>{amount(g,i)}</strong></div>)}</div><div className="c02-fulfilment"><h3>Fulfilment for {g.sellerName}</h3>{stores[g.sellerSlug]?.error?<p role="alert">{stores[g.sellerSlug].error}</p>:!stores[g.sellerSlug]?.store?<div className="c02-skeleton" role="status" aria-label="Loading fulfilment"/>:<>{[['PICKUP','Store pickup','Pick up at the store',PackageCheck,'pickupEnabled'],['DELIVERY','Delivery','Deliver to your address',Truck,'deliveryEnabled']].filter(x=>stores[g.sellerSlug].store[x[4]]).map(([value,label,desc,Icon])=><label className="c02-choice" key={value}><input type="radio" name={'fulfilment-'+g.sellerSlug} checked={choices[g.sellerSlug]===value} onChange={()=>setChoices(s=>({...s,[g.sellerSlug]:value}))}/><Icon size={18}/><span><strong>{label}</strong><small>{desc}</small></span></label>)}{!stores[g.sellerSlug].store.pickupEnabled&&!stores[g.sellerSlug].store.deliveryEnabled&&<p>No fulfilment options available.</p>}</>}</div></div>{quotes[g.sellerSlug]?.key===quoteKey&&quotes[g.sellerSlug]?.error&&<p className="c02-error c02-inline-error" role="alert">{quotes[g.sellerSlug].error}</p>}</article>)}{!groups.length&&<p>No available products selected.</p>}</section>
  {delivery&&<section className="c02-card c02-address-card"><div className="c02-title"><MapPin size={22}/><h2>Delivery address</h2></div>
    <div className="c02-address-preview"><MapPin size={22} aria-hidden="true"/><div className="c02-address-copy">{addressReady?<><strong>{address.deliveryAddress}</strong><small>{address.deliveryLocality}, {address.deliveryArea}, Rwanda</small></>:<><strong>Add a delivery address</strong><small>Use one address for all stores delivering your order.</small></>}</div><button type="button" className="c02-secondary" aria-expanded={!!addressDraft} onClick={()=>setAddressDraft(addressDraft?null:{...address})}><Pencil size={14}/>{addressDraft?'Close':addressReady?'Edit address':'Add address'}</button></div>
    {addressDraft&&<div className="c02-address-editor"><div className="c02-address"><C02LocationPicker label="Province / City" value={draftProvince} options={Object.keys(C02_RW_DISTRICTS)} onChange={province=>setAddressDraft(v=>({...v,province,deliveryArea:'',deliveryLocality:''}))}/><C02LocationPicker key={draftProvince} label="District" value={addressDraft.deliveryArea} options={C02_RW_DISTRICTS[draftProvince]||[]} disabled={!draftProvince} onChange={deliveryArea=>setAddressDraft(v=>({...v,deliveryArea,deliveryLocality:''}))}/>{addressFields.filter(([k])=>k!=='deliveryArea').map(([k,label,auto])=><label key={k} className="c02-address-full"><span>{label}</span><input autoComplete={auto} value={addressDraft[k]} disabled={k==='deliveryLocality'&&!addressDraft.deliveryArea} onChange={e=>setAddressDraft(v=>({...v,[k]:e.target.value}))}/></label>)}</div><div className="c02-address-actions"><button type="button" className="c02-secondary" onClick={()=>setAddressDraft(null)}>Cancel</button><button type="button" className="c02-address-save" disabled={!addressFields.every(([k])=>cleanString(addressDraft[k]))} onClick={commitAddress}>Use this address</button></div><small className="c02-address-hint">Used for this checkout. Delivery charges are verified after you confirm.</small></div>}
  </section>}
  <section className="c02-card c02-payment-new"><div className="c02-title"><CreditCard size={22}/><h2>Payment method</h2></div><fieldset className="c02-reference-providers c02-provider-options" aria-label="Payment methods" >{[['Flutterwave',m6PurchaseMode?'TEST payment':'Currently unavailable'],['MTN MoMo','Coming soon'],['Airtel Money','Coming soon']].map(([name,status],i)=><label className={'c02-provider-tile c02-provider-option'+(i===0?' c02-provider-preferred':'')} key={name}><input type="radio" name="checkout-payment-method" value={name}
    disabled={!(i===0&&m6PurchaseMode&&m6Ready)}
    checked={i===0&&m6PurchaseMode&&m6Ready}
    readOnly/><span className="c02-provider-logo"><img src={C02_REFERENCE_MARKS[i]} alt=""/></span><span className="c02-provider-copy"><strong>{name}</strong><small>{status}</small></span></label>)}</fieldset>{!m6Mode&&<label className="c02-choice" style={{marginTop:12}}><input type="checkbox" checked={requestMode} disabled={requestBusy||requestReceipts.length>0} onChange={e=>setRequestMode(e.target.checked)}/><span><strong>Arrange payment with the store</strong><small>Send order requests without paying online. Each store must confirm availability and payment arrangements.</small></span></label>}</section>
  <details className="c02-card c02-note"><summary>Order instructions (optional)</summary><label><span>Note to store</span><textarea rows={2} value={note} onChange={e=>setNote(e.target.value)}/></label></details>
  </main><aside className="c02-card c02-summary-new" aria-label="Order summary"><div className="c02-title"><ReceiptText size={22}/><h2>Order summary</h2><button type="button" className="c02-mobile-summary-toggle" aria-expanded={mobileSummary} aria-controls="c02-summary-detail" onClick={()=>setMobileSummary(v=>!v)}>{count} {count===1?"item":"items"}<ChevronDown size={16}/></button></div><div id="c02-summary-detail" className={"c02-summary-detail"+(mobileSummary?" c02-summary-expanded":"")}><p>{groups.length} {groups.length===1?'store':'stores'} / {count} {count===1?'item':'items'}</p>{groups.map(g=><details className="c02-summary-store" key={g.sellerSlug} open><summary><Store size={16}/><strong>{g.sellerName}</strong><small>({g.items.length} {g.items.length===1?"item":"items"})</small><ChevronDown size={16} className="c02-summary-chevron"/></summary>{g.items.map(i=><div key={i.key} className="c02-money-row"><span>{i.title} × {i.quantity}</span><b>{amount(g,i)}</b></div>)}</details>)}{summaryTotals.map(t=><div key={t.currency} className="c02-summary-totals"><div className="c02-money-row"><span>Items subtotal</span><b>{formatMoney(t.subtotal,t.currency)}</b></div>{groups.filter(g=>g.currency===t.currency).map(g=><div key={g.sellerSlug} className="c02-money-row"><span>Delivery ({g.sellerName})</span><b>{quote(g)?formatMoney(quote(g).deliveryFee,t.currency):'Pending'}</b></div>)}<div className="c02-money-row c02-total"><strong>{t.ready?'Total payable':'Estimated subtotal'}</strong><strong>{formatMoney(t.ready?t.total:t.subtotal,t.currency)}</strong></div></div>)}{!complete&&groups.length>0&&<p role="status">Complete contact and fulfilment details to verify totals.</p>}{(Object.values(stores).some(s=>s.error)||Object.values(quotes).some(q=>q.key===quoteKey&&q.error))&&<button type="button" className="c02-secondary" onClick={()=>setRetry(n=>n+1)}>Retry verification</button>}</div><div className="c02-action"><div className="c02-mobile-totals">{summaryTotals.map(t=><div key={t.currency} className="c02-money-row"><span>{t.ready?"Total payable":"Estimated subtotal"}</span><strong>{formatMoney(t.ready?t.total:t.subtotal,t.currency)}</strong></div>)}</div>{m6Mode?<><button type="button" className="c02-primary" disabled={!m6Ready||(m6PurchaseMode&&!complete)||
    !!m6Current?.busy||!!m6Current?.result} onClick={runM6} aria-describedby="c02-payment-unavailable"><LockKeyhole size={18}/>{m6PurchaseMode
    ?(m6Current?.busy?"Opening payment…":"Pay now")
    :(m6Current?.busy?"Checking…":m6Current?.result?"TEST passed":
      m6Current?.review?"Test stock reservation":"Review TEST checkout")}<ChevronRight size={19}/></button><small id="c02-payment-unavailable">{m6PurchaseMode
      ?"Sandbox checkout. Single-store pickup only."
      :"Isolated TEST only. No charge or saved order. Uses your signed-in account details. Single-store pickup only."}</small>{m6Current?.review&&<div role="status"><small>Pickup: {m6Current.review.branch.name}{m6Current.review.branch.address?` / ${m6Current.review.branch.address}`:""}</small><small>Verified total: {formatMoney(m6Current.review.total,"RWF")}</small>{m6Current.review.items.map(i=><small key={i.productSlug}>{groups[0]?.items.find(p=>p.slug===i.productSlug)?.title||i.productSlug} × {i.quantity}: {formatMoney(i.lineTotal,"RWF")}</small>)}</div>}{m6Current?.result&&<small role="status">PASS: PostgreSQL order and reservations rolled back; inventory restored. No provider authorization.</small>}{m6Current?.error&&<small className="c02-error" role="alert">{m6Current.error}</small>}</>:<><button type="button" className="c02-primary" disabled={!requestMode||!complete||!!excluded||requestBusy||session.checking||!groups.length||groups.every(g=>requestReceipts.some(r=>r.slug===g.sellerSlug))} onClick={sendSellerRequests} aria-describedby="c02-payment-unavailable">{requestBusy?"Sending requests…":"Send order request"+(groups.length===1?"":"s")}<ChevronRight size={19}/></button><small id="c02-payment-unavailable">No online payment is collected. Stores confirm requests separately.</small>{requestError&&<p className="c02-error" role="alert">{requestError} Retry only with the same details; confirmed requests are not resent.</p>}{requestReceipts.length>0&&<div role="status" className="c02-request-receipts"><strong>{requestReceipts.length} request{requestReceipts.length===1?'':'s'} received</strong>{requestReceipts.map(r=><div key={r.slug}><span>{r.name} / {r.number}</span><a href={'/marketplace/orders/'+encodeURIComponent(r.token)} target="_blank" rel="noopener noreferrer">Track order</a></div>)}<small>Save your private tracking links before leaving checkout. No payment has been collected.</small><button type="button" className="c02-secondary" disabled={requestBusy} onClick={acknowledgeRequests}>Remove submitted items and return to cart</button></div>}</>}</div></aside></div></form></div>;
}
