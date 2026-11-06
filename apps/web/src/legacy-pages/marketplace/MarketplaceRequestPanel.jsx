import "./MarketplaceRequestPolish.css";
import {
  AlertCircle,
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

import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import {
  getMarketplaceStore,
  reviewMarketplaceRequest,
  submitMarketplaceRequest,
} from "../../services/marketplaceApi";
import {
  removeMarketplaceCartKeys,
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

export default function MarketplaceRequestPanel({
  cart,
  onBack,
  onClose,
  notify,
}) {
  const queryClient = useQueryClient();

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

  async function submit(event) {
    event.preventDefault();

    const validationMessage =
      validate();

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
      const requestPayload = {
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

      if (!acceptedReview) {
        const response = await reviewMarketplaceRequest(requestPayload);
        const review = response?.review;
        if (!review?.fingerprint ||
            review?.seller?.slug !== selectedGroup.sellerSlug ||
            review?.currency !== sellerCurrency ||
            !Array.isArray(review?.items)) {
          throw new Error("The server could not verify this order review. Please try again.");
        }
        if (currentReviewKey.current !== reviewKey) {
          throw new Error("Order details changed during review. Please review again.");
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
        setServerReview({ key: reviewKey, review });
        return;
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

  return (
    <form
      className="svx-marketplace-request-form"
      onSubmit={submit}
    >
      <header className="svx-marketplace-customer-panel-head svx-marketplace-request-header">
        <button
          type="button"
          className="svx-marketplace-request-back"
          onClick={onBack}
          aria-label="Back to cart"
        >
          <ArrowLeft
            size={19}
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>Back</span>
        </button>

        <div className="svx-marketplace-request-heading">
          <small>Order request</small>

          <h2>Review Your Request</h2>
          <p>Review your products and details before sending your request to the store.</p>
        </div>

        <button
          type="button"
          className="svx-marketplace-request-close"
          onClick={onClose}
          aria-label="Close request"
        >
          <span>Close</span>
          <X
            size={19}
            strokeWidth={2}
            aria-hidden="true"
          />
        </button>
      </header>
        <div className="svx-marketplace-customer-panel-body">
          {groups.length > 1 ? (
            <section className="svx-marketplace-request-section">
              <label htmlFor="marketplace-request-store">
                Store
              </label>

              <select
                id="marketplace-request-store"
                value={
                  selectedGroup?.sellerSlug ||
                  ""
                }
                onChange={(event) =>
                  setSelectedSellerSlug(
                    event.target.value,
                  )
                }
                disabled={submitting}
              >
                {groups.map((group) => (
                  <option
                    key={group.sellerSlug}
                    value={group.sellerSlug}
                  >
                    {group.sellerName}
                  </option>
                ))}
              </select>

              <small>
                A separate request is sent
                to each store.
              </small>
            </section>
          ) : null}

          <section className="svx-marketplace-request-store-summary">
            <Store size={18} />

            <span>
              <small>Requesting from</small>
              <strong>
                {selectedGroup?.sellerName}
              </strong>
            </span>

            <b>
              {selectedGroup?.items.length ||
                0}{" "}
              {selectedGroup?.items.length ===
              1
                ? "product"
                : "products"}
            </b>
          </section>

          <section className="svx-marketplace-request-section svx-marketplace-request-products-section svx-marketplace-request-step" data-step="1">
            <h3>Products in your request</h3>

            <div className="svx-marketplace-request-products">
              {selectedGroup?.items.map((item) => {
                const quantity = Math.max(
                  1,
                  Number(item.quantity || 1),
                );

                const reviewedItem = acceptedReview?.items?.find(
                  line => line.productSlug === item.slug,
                );
                const unitPrice = Math.max(
                  0,
                  Number(reviewedItem ? reviewedItem.unitPrice : item.price || 0),
                );

                const path =
                  marketplaceProductPath(item);

                return (
                  <article
                    key={item.key}
                    className="svx-marketplace-request-product"
                  >
                    <a
                      href={path}
                      className="svx-marketplace-request-product-image"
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
                        <PackageCheck
                          size={20}
                          aria-hidden="true"
                        />
                      )}
                    </a>

                    <div className="svx-marketplace-request-product-copy">
                      <a
                        href={path}
                        className="svx-marketplace-request-product-title"
                      >
                        {item.title}
                      </a>

                      <span>
                        {quantity} ×{" "}
                        {formatMoney(
                          unitPrice,
                          acceptedReview ? acceptedReview.currency : item.currency,
                        )}
                      </span>

                      <a
                        href={path}
                        className="svx-marketplace-request-product-link"
                      >
                        View product
                      </a>
                    </div>

                    <strong>
                      {formatMoney(
                        unitPrice * quantity,
                        item.currency,
                      )}
                    </strong>
                  </article>
                );
              })}
            </div>
          </section>

          {storeLoading ? (
            <div className="svx-marketplace-request-loading">
              <LoaderCircle size={20} />
              Loading store options
            </div>
          ) : storeError ? (
            <div className="svx-marketplace-request-error">
              <AlertCircle size={18} />
              <span>{storeError}</span>
            </div>
          ) : (
            <>
              <section className="svx-marketplace-request-section svx-marketplace-request-step" data-step="2">
                <h3>Your contact details</h3>

                <div className="svx-marketplace-request-fields">
                  <label>
                    <span>Name</span>
                    <input
                      type="text"
                      autoComplete="name"
                      value={
                        form.customerName
                      }
                      onChange={(event) =>
                        updateField(
                          "customerName",
                          event.target.value,
                        )
                      }
                      placeholder="Your full name"
                      disabled={submitting}
                    />
                  </label>

                  <label>
                    <span>Phone</span>
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={
                        form.customerPhone
                      }
                      onChange={(event) =>
                        updateField(
                          "customerPhone",
                          event.target.value,
                        )
                      }
                      placeholder="Phone number"
                      disabled={submitting}
                    />
                  </label>

                  <label>
                    <span>Email</span>
                    <input
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={
                        form.customerEmail
                      }
                      onChange={(event) =>
                        updateField(
                          "customerEmail",
                          event.target.value,
                        )
                      }
                      placeholder="you@example.com"
                      disabled={submitting}
                    />
                  </label>
                </div>
              </section>

              <section className="svx-marketplace-request-section svx-marketplace-request-step" data-step="3">
                <h3>Preferred contact method</h3>

                <div className="svx-marketplace-request-options">
                  {store?.whatsappAvailable !==
                  false ? (
                    <label>
                      <input
                        type="radio"
                        name="preferredContact"
                        value="WHATSAPP"
                        checked={
                          form.preferredContact ===
                          "WHATSAPP"
                        }
                        onChange={(event) =>
                          updateField(
                            "preferredContact",
                            event.target.value,
                          )
                        }
                        disabled={submitting}
                      />

                      <span>
                        <MessageCircle
                          size={17}
                        />
                        <strong>
                          WhatsApp
                        </strong>
                        <small>
                          A prepared WhatsApp message is available
                          after your request is saved.
                        </small>
                      </span>
                    </label>
                  ) : null}

                  {store?.emailAvailable ? (
                    <label>
                      <input
                        type="radio"
                        name="preferredContact"
                        value="EMAIL"
                        checked={
                          form.preferredContact ===
                          "EMAIL"
                        }
                        onChange={(event) =>
                          updateField(
                            "preferredContact",
                            event.target.value,
                          )
                        }
                        disabled={submitting}
                      />

                      <span>
                        <Mail size={17} />
                        <strong>Email</strong>
                        <small>
                          Send the order to the
                          store and receive a copy.
                        </small>
                      </span>
                    </label>
                  ) : null}
                </div>
              </section>

              <section className="svx-marketplace-request-section svx-marketplace-request-step" data-step="4">
                <h3>Pickup or delivery</h3>

                {store?.pickupEnabled &&
                store?.deliveryEnabled ? (
                  <div className="svx-marketplace-request-options">
                    <label>
                      <input
                        type="radio"
                        name="fulfilmentMethod"
                        value="PICKUP"
                        checked={
                          form.fulfilmentMethod ===
                          "PICKUP"
                        }
                        onChange={(event) =>
                          updateField(
                            "fulfilmentMethod",
                            event.target.value,
                          )
                        }
                        disabled={submitting}
                      />

                      <span>
                        <PackageCheck size={17} />

                        <strong>
                          Store pickup
                        </strong>

                        <small>
                          The store confirms when
                          your products are ready.
                        </small>
                      </span>
                    </label>

                    <label>
                      <input
                        type="radio"
                        name="fulfilmentMethod"
                        value="DELIVERY"
                        checked={
                          form.fulfilmentMethod ===
                          "DELIVERY"
                        }
                        onChange={(event) =>
                          updateField(
                            "fulfilmentMethod",
                            event.target.value,
                          )
                        }
                        disabled={submitting}
                      />

                      <span>
                        <Truck size={17} />

                        <strong>
                          Delivery by{" "}
                          {selectedGroup?.sellerName ||
                            "this store"}
                        </strong>

                        <small>
                          {selectedGroup?.sellerName ||
                            "The store"}{" "}
                          arranges and confirms
                          delivery.
                        </small>
                      </span>
                    </label>
                  </div>
                ) : (
                  <div className="svx-marketplace-request-fixed-option">
                    {store?.deliveryEnabled ? (
                      <Truck size={17} />
                    ) : (
                      <PackageCheck size={17} />
                    )}

                    <span>
                      <strong>
                        {store?.deliveryEnabled
                          ? `Delivery by ${
                              selectedGroup?.sellerName ||
                              "this store"
                            }`
                          : "Store pickup"}
                      </strong>

                      <small>
                        {store?.deliveryEnabled
                          ? `${
                              selectedGroup?.sellerName ||
                              "The store"
                            } will confirm the delivery arrangements.`
                          : `${
                              selectedGroup?.sellerName ||
                              "The store"
                            } will confirm when your products are ready.`}
                      </small>
                    </span>
                  </div>
                )}

                {form.fulfilmentMethod ===
                "DELIVERY" ? (
                  <div className="svx-marketplace-request-delivery">
                    <label>
                      <span>
                        Delivery address
                      </span>

                      <textarea
                        value={
                          form.deliveryAddress
                        }
                        onChange={(event) =>
                          updateField(
                            "deliveryAddress",
                            event.target.value,
                          )
                        }
                        placeholder="Road, building, address or nearby landmark"
                        required
                        autoComplete="street-address"
                        rows={3}
                        disabled={submitting}
                      />
                    </label>

                    <div>
                      <label>
                        <span>
                          {deliveryAreaLabel}
                          {!usesDistrictSector ? (
                            <small>
                              Optional
                            </small>
                          ) : null}
                        </span>

                        <input
                          type="text"
                          value={
                            form.deliveryArea
                          }
                          required={
                            usesDistrictSector
                          }
                          autoComplete="address-level2"
                          onChange={(event) =>
                            updateField(
                              "deliveryArea",
                              event.target.value,
                            )
                          }
                          placeholder={
                            usesDistrictSector
                              ? "Enter district"
                              : "Enter area or city"
                          }
                          disabled={submitting}
                        />
                      </label>

                      <label>
                        <span>
                          {deliveryLocalityLabel}
                        </span>

                        <input
                          type="text"
                          value={
                            form.deliveryLocality
                          }
                          required
                          autoComplete="address-level3"
                          onChange={(event) =>
                            updateField(
                              "deliveryLocality",
                              event.target.value,
                            )
                          }
                          placeholder={
                            usesDistrictSector
                              ? "Enter sector"
                              : "Enter locality"
                          }
                          disabled={submitting}
                        />
                      </label>
                    </div>

                    <p>
                      <MapPin size={14} />

                      {deliveryFee > 0
                        ? `Standard delivery fee: ${formatMoney(
                            deliveryFee,
                            sellerCurrency,
                          )}. The store will confirm the delivery details.`
                        : `${
                            selectedGroup?.sellerName ||
                            "The store"
                          } will confirm the delivery arrangements.`}
                    </p>
                  </div>
                ) : null}
              </section>

              <section className="svx-marketplace-request-section">
                <label>
                  <span>
                    Note to store
                  </span>

                  <textarea
                    value={
                      form.customerNote
                    }
                    onChange={(event) =>
                      updateField(
                        "customerNote",
                        event.target.value,
                      )
                    }
                    placeholder="Optional instructions"
                    rows={3}
                    disabled={submitting}
                  />
                </label>
              </section>

              <aside className="svx-marketplace-request-review" aria-label="Request summary">
                <h3>Request Summary</h3>
                <div className="svx-marketplace-request-review-store">
                  <span>Seller</span>
                  <strong>{selectedGroup?.sellerName}</strong>
                </div>
              <section className="svx-marketplace-request-total">
                <span>
                  <small>
                    Product total
                  </small>
                  <strong>
                    {formatMoney(
                      acceptedReview ? acceptedReview.subtotal : selectedGroup?.subtotal,
                      sellerCurrency,
                    )}
                  </strong>
                </span>

                {form.fulfilmentMethod ===
                "DELIVERY" ? (
                  <span>
                    <small>
                      Delivery
                    </small>

                    <strong>
                      {formatMoney(
                        acceptedReview ? acceptedReview.deliveryFee : deliveryFee,
                        sellerCurrency,
                      )}
                    </strong>
                  </span>
                ) : null}

                <span>
                  <small>
                    {acceptedReview ? "Server-confirmed review total" : "Estimated total"}
                  </small>

                  <strong>
                    {formatMoney(
                      acceptedReview ? acceptedReview.total : estimatedTotal,
                      sellerCurrency,
                    )}
                  </strong>
                </span>

                <p>
                  {acceptedReview
                    ? "Verified against the seller's current catalogue. The server rechecks terms when you submit."
                    : "Estimates only. Select Review order to verify stock, price, currency and delivery with the server."}
                </p>
              </section>

              {acceptedReview ? (
                <div className="svx-marketplace-request-verified" role="status" aria-live="polite">
                  <strong>Verified seller: {acceptedReview.seller.name}</strong>
                  <p>Currency: {acceptedReview.currency}. {acceptedReview.deliveryNotice}</p>
                  <p>{acceptedReview.cancellationNotice}</p>
                  <p>{acceptedReview.paymentNotice}</p>
                </div>
              ) : null}

              {submitError ? (
                <div
                  className="svx-marketplace-request-error"
                  role="alert"
                >
                  <AlertCircle size={18} />
                  <span>
                    {submitError}
                  </span>
                </div>
              ) : null}

        {!storeLoading &&
        !storeError &&
        store ? (
          <footer className="svx-marketplace-request-footer">
            <button
              type="submit"
              className="svx-marketplace-request-button"
              disabled={
                submitting ||
                !selectedGroup
              }
            >
              {submitting ? (
                <LoaderCircle
                  size={17}
                  className="svx-marketplace-request-spinner"
                />
              ) : form.preferredContact ===
                "EMAIL" ? (
                <Mail size={17} />
              ) : (
                <MessageCircle size={17} />
              )}

              {submitting
                ? "Checking request…"
                : acceptedReview
                  ? "Submit verified request"
                  : "Review order"}
            </button>

            <small>
              No payment is collected. The seller reviews your request.
            </small>
          </footer>
        ) : null}
                <p className="svx-marketplace-request-review-help">
                  This is a request, not a purchase. Availability, delivery and
                  payment arrangements are confirmed by the seller.
                </p>
              </aside>


            </>
          )}
        </div>


    </form>
  );
}
