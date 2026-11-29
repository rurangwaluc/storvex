import {
  Fragment,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  useQuery,
} from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronRight,
  GitCompareArrows,
  Heart,
  Minus,
  PackageCheck,
  Plus,
  RefreshCw,
  ShoppingCart,
  Star,
  Store,
  Truck,
} from "lucide-react";
import {
  Link,
  useNavigate,
  useParams,
} from "react-router-dom";
import toast from "react-hot-toast";

import {
  getMarketplaceProduct,
  listMarketplaceProducts,
} from "../../services/marketplaceApi";
import {
  marketplaceQueryKeys,
} from "../../lib/marketplaceQueryKeys";
import {
  MarketplaceFooter,
  MarketplaceHeader,
  ProductCard,
  formatMoney,
  marketplaceErrorMessage,
} from "./MarketplaceHome";
import {
  marketplaceProductKey,
  marketplaceProductAvailable,
  marketplaceAvailability,
  openMarketplaceCustomerPanel,
  syncMarketplaceProductSnapshots,
  useMarketplaceCustomerStore,
} from "./marketplaceCustomerStore";
import {
  trackMarketplaceActivityQuietly,
} from "./marketplaceAnalytics";
import {
  marketplaceComparisonFields,
  marketplaceDiscountPercent,
  marketplaceFieldValue,
} from "./marketplaceCategoryDefinitions";
import {
  marketplaceProductBreadcrumbs,
  marketplaceProductCanonical,
} from "../../lib/seo/marketplaceProductSeo";

import "../public/LandingPage.css";
import "./MarketplacePublic.css";
import "./MarketplaceProductCard.css";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceProductDetails.css";
import MarketplaceStorePublicSettings from "./MarketplaceStorePublicSettings";
import MarketplaceProductFeedback from "./MarketplaceProductFeedback";

function cx(...values) {
  return values.filter(Boolean).join(" ");
}

function cleanString(value) {
  return String(value || "").trim();
}

function imageUrl(
  image,
  {
    thumbnail = false,
  } = {},
) {
  if (typeof image === "string") {
    return cleanString(image);
  }

  return cleanString(
    thumbnail
      ? image?.thumbnailUrl ||
          image?.url
      : image?.url ||
          image?.thumbnailUrl,
  );
}

function imageDimension(
  image,
  field,
  fallback,
) {
  const value = Number(image?.[field]);

  return Number.isFinite(value) &&
    value > 0
    ? value
    : fallback;
}

function whatsappUrl(phone) {
  const digits = cleanString(phone).replace(/\D+/g, "");

  if (!digits) return "";

  return `https://wa.me/${digits}`;
}

function ProductDetailsSkeleton() {
  return (
    <main
      className="svx-product-skeleton"
      aria-label="Loading product details"
      aria-busy="true"
    >
      <div className="svx-product-skeleton-breadcrumb">
        <span />
        <span />
        <span />
      </div>

      <section className="svx-product-skeleton-hero">
        <div className="svx-product-skeleton-gallery">
          <div className="svx-product-skeleton-image svx-skeleton-shape" />

          <div className="svx-product-skeleton-thumbnails">
            {Array.from({ length: 3 }).map((_, index) => (
              <span
                key={index}
                className="svx-skeleton-shape"
              />
            ))}
          </div>
        </div>

        <div className="svx-product-skeleton-summary">
          <div className="svx-product-skeleton-store">
            <span className="svx-skeleton-shape" />

            <div>
              <i className="svx-skeleton-shape" />
              <i className="svx-skeleton-shape" />
            </div>
          </div>

          <div className="svx-product-skeleton-title">
            <span className="svx-skeleton-shape" />
            <span className="svx-skeleton-shape" />
          </div>

          <div className="svx-product-skeleton-copy">
            <span className="svx-skeleton-shape" />
            <span className="svx-skeleton-shape" />
          </div>

          <div className="svx-product-skeleton-price svx-skeleton-shape" />

          <div className="svx-product-skeleton-availability">
            <span className="svx-skeleton-shape" />

            <div>
              <i className="svx-skeleton-shape" />
              <i className="svx-skeleton-shape" />
            </div>
          </div>

          <div className="svx-product-skeleton-buy">
            <span className="svx-skeleton-shape" />
            <span className="svx-skeleton-shape" />
          </div>

          <div className="svx-product-skeleton-actions">
            <span className="svx-skeleton-shape" />
            <span className="svx-skeleton-shape" />
          </div>

          <div className="svx-product-skeleton-fulfilment">
            <span className="svx-skeleton-shape" />

            <div>
              <i className="svx-skeleton-shape" />
              <i className="svx-skeleton-shape" />
            </div>
          </div>
        </div>
      </section>

      <section className="svx-product-skeleton-information">
        {Array.from({ length: 2 }).map((_, index) => (
          <article key={index}>
            <span className="svx-skeleton-shape" />
            <span className="svx-skeleton-shape" />

            <div>
              {Array.from({ length: 4 }).map(
                (_, rowIndex) => (
                  <i
                    key={rowIndex}
                    className="svx-skeleton-shape"
                  />
                ),
              )}
            </div>
          </article>
        ))}
      </section>

      <section className="svx-product-skeleton-related">
        <span className="svx-skeleton-shape" />

        <div>
          {Array.from({ length: 4 }).map((_, index) => (
            <article key={index}>
              <i className="svx-skeleton-shape" />
              <i className="svx-skeleton-shape" />
              <i className="svx-skeleton-shape" />
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

function productDescriptionPreview(
  value,
  maximumWords = 18,
) {
  const words = cleanString(value)
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean);

  if (!words.length) {
    return "";
  }

  const preview = words
    .slice(0, maximumWords)
    .join(" ")
    .replace(/[.,;:!?]+$/, "");

  return words.length > maximumWords
    ? `${preview}...`
    : preview;
}

function humanizeMarketplaceValues(values) {
  return (Array.isArray(values) ? values : [])
    .map((value) =>
      cleanString(value)
        .toLowerCase()
        .replace(/[_-]+/g, " ")
        .replace(/\b\w/g, (letter) =>
          letter.toUpperCase(),
        ),
    )
    .filter(Boolean)
    .join(", ");
}

function DetailState({
  icon: Icon,
  title,
  text,
  action,
}) {
  return (
    <main className="svx-product-detail-state">
      <div>
        <Icon size={31} strokeWidth={1.9} />

        <h1>{title}</h1>
        <p>{text}</p>

        {action}
      </div>
    </main>
  );
}

export default function MarketplaceProductDetails() {
  const { storeSlug, productSlug } = useParams();
  const navigate = useNavigate();
  const customerStore = useMarketplaceCustomerStore();

  const [activeImageIndex, setActiveImageIndex] =
    useState(0);
  const [quantity, setQuantity] = useState(1);

  const productQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.product({
        storeSlug,
        productSlug,
      }),
    queryFn: () =>
      getMarketplaceProduct(
        storeSlug,
        productSlug,
      ),
    enabled:
      Boolean(storeSlug) &&
      Boolean(productSlug),
    staleTime: 2 * 60_000,
    gcTime: 15 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const productData =
    productQuery.data || null;

  const product =
    productData?.product || null;

  const store =
    productData?.store || null;

  const relatedParams = useMemo(
    () => ({
      category:
        product?.category || undefined,
      limit: 5,
    }),
    [
      product?.category,
    ],
  );

  const relatedQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.products(
        relatedParams,
      ),
    queryFn: () =>
      listMarketplaceProducts(
        relatedParams,
      ),
    enabled: Boolean(product?.category),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const relatedProducts = useMemo(() => {
    const items =
      Array.isArray(
        relatedQuery.data?.products,
      )
        ? relatedQuery.data.products
        : [];

    return items
      .filter(
        (item) =>
          !(
            item.slug === product?.slug &&
            item.seller?.slug ===
              product?.seller?.slug
          ),
      )
      .slice(0, 4);
  }, [
    relatedQuery.data,
    product?.slug,
    product?.seller?.slug,
  ]);

  const loading =
    productQuery.isPending;

  const error =
    productQuery.error
      ? marketplaceErrorMessage(
          productQuery.error,
        )
      : "";

  function loadProduct() {
    return productQuery.refetch();
  }

  useEffect(() => {
    if (!product) return;

    setActiveImageIndex(0);
    setQuantity(1);

    syncMarketplaceProductSnapshots([
      product,
    ]);

    trackMarketplaceActivityQuietly({
      eventType: "PRODUCT_VIEW",
      storeSlug,
      productSlug,
      source: "product-details",
    });
  }, [
    product,
    productSlug,
    storeSlug,
  ]);

  useEffect(() => {
    window.scrollTo({
      top: 0,
      behavior: "auto",
    });
  }, [productSlug, storeSlug]);

  useEffect(() => {
    if (!product?.title) return undefined;

    const previousTitle = document.title;
    document.title = `${product.title} from ${store?.name || product.seller?.name} | Storvex Marketplace`;

    return () => {
      document.title = previousTitle;
    };
  }, [product?.seller?.name, product?.title, store?.name]);

  const images = useMemo(() => {
    if (!product) return [];

    const productImages = Array.isArray(product.images)
      ? product.images.filter((image) => imageUrl(image))
      : [];

    const orderedImages = [...productImages].sort(
      (first, second) => {
        const primaryDifference =
          Number(Boolean(second?.isPrimary)) -
          Number(Boolean(first?.isPrimary));

        if (primaryDifference !== 0) {
          return primaryDifference;
        }

        return (
          Number(first?.sortOrder || 0) -
          Number(second?.sortOrder || 0)
        );
      },
    );

    const fallbackImage = product.image;

    if (
      fallbackImage &&
      imageUrl(fallbackImage) &&
      !orderedImages.some(
        (image) =>
          imageUrl(image) === imageUrl(fallbackImage),
      )
    ) {
      orderedImages.push(fallbackImage);
    }

    return orderedImages;
  }, [product]);

  const activeImage =
    images[activeImageIndex] || images[0] || null;

  const key = product
    ? marketplaceProductKey(product)
    : "";

  const inCart = key
    ? customerStore.isInCart(key)
    : false;

  const inWishlist = key
    ? customerStore.isInWishlist(key)
    : false;

  const inCompare = key
    ? customerStore.isInCompare(key)
    : false;

  const availability = marketplaceAvailability(product);

  const storeClosed = Boolean(
    store?.temporarilyClosed ||
      product?.seller?.temporarilyClosed,
  );

  const canAddToCart =
    Boolean(product) &&
    marketplaceProductAvailable(product);

  const discountPercent = product
    ? marketplaceDiscountPercent(product)
    : 0;

  const saving = product?.onSale
    ? Math.max(
        0,
        Number(product.regularPrice || 0) -
          Number(product.price || 0),
      )
    : 0;

  // Use only published, public product data. Never infer technical values.
  // Category comparison fields are already curated by Marketplace rules.
  const specificationRows = product
    ? (() => {
        const rows = [];
        const seen = new Set();
        const add = (label, rawValue) => {
          if (typeof rawValue !== "string" && typeof rawValue !== "number") {
            return;
          }
          const name = String(label || "").trim();
          const value = String(rawValue).trim();
          const key = name.toLocaleLowerCase();
          if (!name || !value || ["—", "-", "n/a", "not specified"].includes(value.toLocaleLowerCase()) || seen.has(key)) {
            return;
          }
          seen.add(key);
          rows.push({ key, label: name, value });
        };
        add("Brand", product.brand);
        add("Category", product.category);
        add("Subcategory", product.subcategory);
        add("Product type", product.leafCategory);
        for (const field of marketplaceComparisonFields([product])) {
          add(field.label, marketplaceFieldValue(product, field));
        }
        return rows;
      })()
    : [];

  const whatsapp = whatsappUrl(
    store?.whatsappPhone,
  );

  const storeSearchUrl = `/marketplace?search=${encodeURIComponent(
    store?.name || "",
  )}`;
  const canonical = product
    ? marketplaceProductCanonical(storeSlug, productSlug)
    : "";
  const breadcrumbs = product && store
    ? marketplaceProductBreadcrumbs({ product, store, canonical })
    : [];

  function decreaseQuantity() {
    setQuantity((current) =>
      Math.max(1, current - 1),
    );
  }

  function increaseQuantity() {
    setQuantity((current) =>
      Math.min(99, current + 1),
    );
  }

  function addToCart() {
    if (!product) return;

    const result = customerStore.addToCart(
      product,
      quantity,
    );

    if (!result.ok) {
      if (result.reason === "STORE_CLOSED") {
        toast.error(
          "This store is temporarily closed.",
        );
        return;
      }

      toast.error(
        "This product is not available.",
      );
      return;
    }

    const added = result.addedQuantity;

    toast.success(
      result.limited
        ? `${added} ${
            added === 1 ? "item was" : "items were"
          } added. Available stock limit reached.`
        : `${added} ${
            added === 1 ? "item" : "items"
          } added to cart.`,
    );

    trackMarketplaceActivityQuietly({
      eventType: "ADD_TO_CART",
      storeSlug,
      productSlug,
      source: "product-details",
    });

    setQuantity(1);
    openMarketplaceCustomerPanel("cart");
  }

  function toggleWishlist() {
    if (!product) return;

    const active =
      customerStore.toggleWishlist(product);

    if (active) {
      trackMarketplaceActivityQuietly({
        eventType: "SAVE_PRODUCT",
        storeSlug,
        productSlug,
        source: "product-details",
      });
    }

    toast.success(
      active
        ? `${product.title} saved to wishlist`
        : `${product.title} removed from wishlist`,
    );
  }

  function toggleCompare() {
    if (!product) return;

    const result =
      customerStore.toggleCompare(product);

    if (result.reason === "LIMIT") {
      toast.error(
        "You can compare up to 4 products.",
      );
      return;
    }

    if (result.reason === "CATEGORY") {
      toast.error(
        "Choose products from the same category.",
      );
      return;
    }

    if (result.active) {
      trackMarketplaceActivityQuietly({
        eventType: "ADD_TO_COMPARE",
        storeSlug,
        productSlug,
        source: "product-details",
      });
    }

    toast.success(
      result.active
        ? `${product.title} added to comparison`
        : `${product.title} removed from comparison`,
    );
  }

  return (
    <div className="storvex-landing storvex-marketplace svx-product-detail-page">
      <MarketplaceHeader />

      {loading ? (
        <ProductDetailsSkeleton />
      ) : error || !product || !store ? (
        <DetailState
          icon={AlertCircle}
          title="Product unavailable"
          text={
            error ||
            "This product could not be found."
          }
          action={
            <div className="svx-product-state-actions">
              <button
                type="button"
                onClick={loadProduct}
              >
                <RefreshCw size={16} />
                Try again
              </button>

              <Link to="/marketplace">
                Back to Marketplace
              </Link>
            </div>
          }
        />
      ) : (
        <>
          <main className="svx-product-detail-main">
            <div className="svx-product-navigation">
              <nav
                className="svx-product-breadcrumb"
                aria-label="Product breadcrumb"
              >
                {breadcrumbs.map((item, index) => (
                  <Fragment key={`${item.name}-${index}`}>
                    {index > 0 ? <ChevronRight size={14} aria-hidden="true" /> : null}
                    {item.url && index < breadcrumbs.length - 1 ? (
                      <Link to={item.url}>{item.name}</Link>
                    ) : (
                      <span aria-current={index === breadcrumbs.length - 1 ? "page" : undefined}>
                        {item.name}
                      </span>
                    )}
                  </Fragment>
                ))}
              </nav>
              <button
                type="button"
                className="svx-product-back"
                onClick={() => navigate(-1)}
              >
                <ArrowLeft size={17} aria-hidden="true" />
                Back
              </button>
            </div>

            <section className="svx-product-detail-hero">
              <div className="svx-product-media-column">
                <div

                  className={cx(

                    "svx-product-gallery",

                    images.length === 1

                      ? "has-single-image"

                      : "has-multiple-images",

                  )}

                >
                  {images.length > 1 ? (
                    <div
                      className="svx-product-thumbnails"
                      aria-label="Product images"
                    >
                      {images.map((image, index) => (
                        <button
                          type="button"
                          key={`${imageUrl(image)}-${index}`}
                          className={
                            index === activeImageIndex
                              ? "is-active"
                              : ""
                          }
                          onClick={() =>
                            setActiveImageIndex(index)
                          }
                          aria-label={`Show product image ${index + 1}`}
                          aria-pressed={
                            index === activeImageIndex
                          }
                        >
                          <img
                            src={imageUrl(image, {
                              thumbnail: true,
                            })}
                            alt=""
                            width={imageDimension(
                              image,
                              "thumbnailWidth",
                              480,
                            )}
                            height={imageDimension(
                              image,
                              "thumbnailHeight",
                              480,
                            )}
                            loading="lazy"
                            decoding="async"
                          />
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="svx-product-main-image">
                    <img
                      src={imageUrl(activeImage)}
                      alt={
                        activeImage?.altText ||
                        product.title
                      }
                      width={imageDimension(
                        activeImage,
                        "width",
                        1600,
                      )}
                      height={imageDimension(
                        activeImage,
                        "height",
                        1600,
                      )}
                      loading="eager"
                      decoding="async"
                      fetchPriority="high"
                    />

                    {product.onSale ? (
                      <span className="svx-product-sale-text">
                        Save {discountPercent}%
                      </span>
                    ) : null}
                  </div>
                </div>

              </div>

              <aside className="svx-product-summary">
                <Link
                  to={storeSearchUrl}
                  className="svx-product-store-line"
                >
                  <span className="svx-product-store-line-icon">
                    <Store size={18} />
                  </span>

                  <span>
                    <small>Sold by</small>
                    <strong>{store.name}</strong>
                  </span>

                  <ChevronRight size={17} />
                </Link>

                <div className="svx-product-heading">
                  <span className="svx-product-premium-eyebrow">Explore the details</span>
                  <h1>{product.title}</h1>
                  {Number(product.reviewCount) > 0 &&
                    Number.isFinite(Number(product.averageRating)) &&
                    Number(product.averageRating) > 0 &&
                    Number(product.averageRating) <= 5 ? (
                    <a
                      className="svx-product-title-rating"
                      href="#product-reviews"
                      aria-label={`${Number(product.averageRating).toFixed(1)} out of 5 stars from ${Number(product.reviewCount)} ${Number(product.reviewCount) === 1 ? "review" : "reviews"}. Jump to reviews`}
                    >
                      <span className="svx-product-title-rating__stars" aria-hidden="true">
                        {Array.from({ length: 5 }, (_, index) => (
                          <Star
                            key={index}
                            size={15}
                            fill={index < Math.round(Number(product.averageRating)) ? "currentColor" : "none"}
                          />
                        ))}
                      </span>
                      <strong>{Number(product.averageRating).toFixed(1)}</strong>
                      <span>({Number(product.reviewCount)} {Number(product.reviewCount) === 1 ? "review" : "reviews"})</span>
                    </a>
                  ) : null}

                  {product.description ? (
                    <p className="svx-product-description">
                      {productDescriptionPreview(
                        product.description,
                      )}
                    </p>
                  ) : null}
                </div>

                <div
                  className={cx(
                    "svx-product-price",
                    product.onSale && "is-sale",
                  )}
                >
                  {product.onSale ? (
                    <small>Sale price</small>
                  ) : null}

                  <div>
                    <strong>
                      {formatMoney(
                        product.price,
                        product.currency,
                      )}
                    </strong>

                    {product.onSale ? (
                      <del>
                        {formatMoney(
                          product.regularPrice,
                          product.currency,
                        )}
                      </del>
                    ) : null}
                  </div>

                  {product.onSale && saving > 0 ? (
                    <span>
                      You save{" "}
                      {formatMoney(
                        saving,
                        product.currency,
                      )}
                    </span>
                  ) : null}
                </div>

                <div className="svx-product-purchase-card">
                  <div className="svx-product-availability">
                    <PackageCheck size={19} />

                    <span>
                      <strong>
                        {storeClosed
                          ? "Store temporarily closed"
                          : availability === "in_stock"
                            ? "In stock"
                            : availability === "out_of_stock"
                              ? "Out of stock"
                              : "Unavailable"}
                      </strong>

                      <small>
                        Availability is confirmed before the
                        store accepts your request.
                      </small>
                    </span>
                  </div>

                  <div className="svx-product-buy-row">
                    <div
                      className="svx-product-quantity"
                      aria-label="Quantity"
                    >
                      <button
                        type="button"
                        onClick={decreaseQuantity}
                        disabled={quantity <= 1}
                        aria-label="Reduce quantity"
                      >
                        <Minus size={16} />
                      </button>

                      <strong>{quantity}</strong>

                      <button
                        type="button"
                        onClick={increaseQuantity}
                        disabled={
                          quantity >= 99 || !canAddToCart
                        }
                        aria-label="Increase quantity"
                      >
                        <Plus size={16} />
                      </button>
                    </div>

                    <button
                      type="button"
                      className={cx(
                        "svx-product-add-cart",
                        inCart && "is-active",
                      )}
                      onClick={addToCart}
                      disabled={!canAddToCart}
                    >
                      {inCart ? (
                        <Check size={19} />
                      ) : (
                        <ShoppingCart size={19} />
                      )}

                      <span>
                        {storeClosed
                          ? "Store closed"
                          : inCart
                            ? "Add more to cart"
                            : "Add to cart"}
                      </span>
                    </button>
                  </div>

                  <div className="svx-product-secondary-actions">
                    <button
                      type="button"
                      className={
                        inWishlist ? "is-active" : ""
                      }
                      onClick={toggleWishlist}
                      aria-pressed={inWishlist}
                    >
                      <Heart size={17} />

                      {inWishlist
                        ? "Saved"
                        : "Save product"}
                    </button>

                    <button
                      type="button"
                      className={
                        inCompare ? "is-active" : ""
                      }
                      onClick={toggleCompare}
                      aria-pressed={inCompare}
                    >
                      <GitCompareArrows size={17} />

                      {inCompare
                        ? "In comparison"
                        : "Compare"}
                    </button>
                  </div>
                </div>

              </aside>
            </section>

            <section className="svx-product-content-grid">
              <div className="svx-product-content-main">
                {product.description ? (
                  <article
                    id="product-overview"
                    className="svx-product-overview"
                  >
                    <header>
                      <small>Product overview</small>
                      <h2>About this product</h2>
                    </header>

                    <p>{product.description}</p>
                  </article>
                ) : null}

                <article
                  id="product-specifications"
                  className="svx-product-info-section"
                >
                  <header>
                    <small>Product details</small>
                    <h2>Specifications</h2>
                    <p>Published product information, supplied by the seller.</p>
                  </header>
                  {specificationRows.length ? (
                    <div className="svx-product-specifications-scroll">
                      <table className="svx-product-specifications">
                        <caption className="svx-visually-hidden">
                          Product specifications and category details
                        </caption>
                        <thead>
                          <tr><th scope="col">Specification</th><th scope="col">Details</th></tr>
                        </thead>
                        <tbody>
                          {specificationRows.map((row) => (
                            <tr key={row.key}>
                              <th scope="row">{row.label}</th>
                              <td>{row.value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="svx-product-specifications-empty">
                      This store has not published product specifications yet.
                    </p>
                  )}
                </article>
              </div>

              <aside
                id="product-store"
                className="svx-product-store-panel"
              >
                <header>
                  <div className="svx-product-store-logo">
                    {store.logoUrl ? (
                      <img
                        src={store.logoUrl}
                        alt={`${store.name} logo`}
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <Store size={23} />
                    )}
                  </div>

                  <span>
                    <small>Available from</small>
                    <strong>{store.name}</strong>

                  </span>
                </header>

                {store.description ? (
                  <p>{store.description}</p>
                ) : null}
                <MarketplaceStorePublicSettings store={store} compact/>

                <dl>
                  {store.paymentMethods?.length ? (
                    <div>
                      <dt>Payment</dt>
                      <dd>
                        {humanizeMarketplaceValues(
                          store.paymentMethods,
                        )}
                      </dd>
                    </div>
                  ) : null}

                </dl>

                <div className="svx-product-store-actions">
                  {whatsapp ? (
                    <a
                      href={whatsapp}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Contact store
                    </a>
                  ) : null}

                  <Link to={storeSearchUrl}>
                    More from this store
                  </Link>
                </div>
              </aside>
            </section>

            <MarketplaceProductFeedback
              key={`${storeSlug}/${productSlug}`}
              storeSlug={storeSlug}
              productSlug={productSlug}
            />

            {relatedProducts.length ? (
              <section
                id="similar-products"
                className="svx-product-related"
              >
                <header>
                  <div>
                    <small>More to explore</small>
                    <h2>Similar products</h2>
                    <p>
                      More available products in this category.
                    </p>
                  </div>

                  <Link
                    to={`/marketplace?category=${encodeURIComponent(
                      product.category || "",
                    )}`}
                  >
                    View all
                    <ChevronRight size={15} />
                  </Link>
                </header>

                <div className="svx-commerce-product-grid svx-product-related-grid">
                  {relatedProducts.map((item) => (
                    <ProductCard
                      key={`${item.seller.slug}-${item.slug}`}
                      product={item}
                    />
                  ))}
                </div>
              </section>
            ) : null}

            <div
              className="svx-product-mobile-purchase"
              aria-label="Product purchase"
            >
              <div>
                <small>Price</small>

                <strong>
                  {formatMoney(
                    product.price,
                    product.currency,
                  )}
                </strong>
              </div>

              <button
                type="button"
                onClick={addToCart}
                disabled={!canAddToCart}
              >
                {inCart ? (
                  <Check size={18} />
                ) : (
                  <ShoppingCart size={18} />
                )}

                <span>
                  {storeClosed
                    ? "Store closed"
                    : inCart
                      ? "Add more"
                      : "Add to cart"}
                </span>
              </button>
            </div>


          </main>

          <MarketplaceFooter showCta={false} homepageVariant />
        </>
      )}
    </div>
  );
}
