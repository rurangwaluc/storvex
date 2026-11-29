import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useQuery,
} from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Home,
  PackageSearch,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Store,
  Tags,
  Truck,
  X,
} from "lucide-react";
import {
  Link,
  useParams,
  useSearchParams,
} from "react-router-dom";

import {
  getMarketplaceCatalogue,
  listMarketplaceProducts,
  listMarketplaceStores,
} from "../../services/marketplaceApi";
import {
  marketplaceQueryKeys,
} from "../../lib/marketplaceQueryKeys";
import {
  normalizeMarketplaceCategoryQuery,
} from "../../lib/marketplaceCategoryQuery";
import {
  syncMarketplaceProductSnapshots,
} from "./marketplaceCustomerStore";
import {
  LoadingProducts,
  MarketplaceFooter,
  MarketplaceHeader,
  ProductCard,
} from "./MarketplaceHome";

import "../public/LandingPage.css";
import "./MarketplacePublic.css";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceCategoryReference.css";
import "./MarketplaceProductCard.css";
import "./MarketplaceCategoryResponsive.css";

const DEFAULT_CATEGORY_PAGE_SIZE = 9;

const categoryHeroImages = {
  electronics:
    "/marketplace/categories/electronics.webp",
  hardware:
    "/marketplace/categories/hardware.webp",
  "home-and-kitchen":
    "/marketplace/categories/home-kitchen.webp",
  lighting:
    "/marketplace/categories/lighting.webp",
  "spare-parts":
    "/marketplace/categories/spare-parts.webp",
};

const sortOptions = [
  {
    value: "newest",
    label: "Newest",
  },
  {
    value: "price_asc",
    label: "Lowest price",
  },
  {
    value: "price_desc",
    label: "Highest price",
  },
  {
    value: "name",
    label: "Product name",
  },
];

const priceRanges = [
  {
    label: "Under 100K",
    minimum: "",
    maximum: "100000",
  },
  {
    label: "100K to 500K",
    minimum: "100000",
    maximum: "500000",
  },
  {
    label: "500K to 1M",
    minimum: "500000",
    maximum: "1000000",
  },
  {
    label: "Above 1M",
    minimum: "1000000",
    maximum: "",
  },
];

function cleanString(value) {
  return String(value || "").trim();
}

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

function marketplaceErrorMessage(error) {
  return (
    error?.message ||
    error?.data?.message ||
    "Products could not be loaded. Check your connection and try again."
  );
}

function findCategoryPath(categories, slug) {
  const target = cleanString(slug);

  if (!target) return null;

  for (const category of categories) {
    if (category.slug === target) {
      return {
        category,
        subcategory: null,
        leafCategory: null,
        breadcrumbs: [category],
      };
    }

    for (const subcategory of category.children || []) {
      if (subcategory.slug === target) {
        return {
          category,
          subcategory,
          leafCategory: null,
          breadcrumbs: [
            category,
            subcategory,
          ],
        };
      }

      for (
        const leafCategory
        of subcategory.children || []
      ) {
        if (leafCategory.slug === target) {
          return {
            category,
            subcategory,
            leafCategory,
            breadcrumbs: [
              category,
              subcategory,
              leafCategory,
            ],
          };
        }
      }
    }
  }

  return null;
}

function pageNumbersFor(pagination) {
  const totalPages = Math.max(
    1,
    Number(pagination.pages || 1),
  );

  const candidates = new Set([
    1,
    totalPages,
    pagination.page - 2,
    pagination.page - 1,
    pagination.page,
    pagination.page + 1,
    pagination.page + 2,
  ]);

  return Array.from(candidates)
    .filter(
      (value) =>
        value >= 1 &&
        value <= totalPages,
    )
    .sort((left, right) => left - right);
}

export default function MarketplaceCategory({
  categorySlugOverride = "",
  initialCatalogueData,
  initialProductData,
  initialStoresData,
  serverIntro = null,
} = {}) {
  const { categorySlug: routeCategorySlug = "" } = useParams();
  const categorySlug = categorySlugOverride || routeCategorySlug;

  const [searchParams, setSearchParams] =
    useSearchParams();

  const initialQuery = normalizeMarketplaceCategoryQuery(searchParams);
  const initialSearch = initialQuery.search;
  const initialSort = initialQuery.sort;
  const initialFulfilment = initialQuery.fulfilment;
  const initialMinimumPrice = initialQuery.minPrice;
  const initialMaximumPrice = initialQuery.maxPrice;
  const initialOnSale = initialQuery.onSale;
  const initialStore = initialQuery.store;
  const initialBrands = initialQuery.brands;
  const initialAvailability = initialQuery.availability;
  const initialSubcategories = initialQuery.subcategories;
  const initialPageSize = initialQuery.limit;
  const initialPage = initialQuery.page;

  const [searchInput, setSearchInput] =
    useState(initialSearch);
  const [search, setSearch] =
    useState(initialSearch);
  const [sort, setSort] =
    useState(initialSort);
  const [fulfilment, setFulfilment] =
    useState(initialFulfilment);
  const [minimumPrice, setMinimumPrice] =
    useState(initialMinimumPrice);
  const [maximumPrice, setMaximumPrice] =
    useState(initialMaximumPrice);
  const [onSaleOnly, setOnSaleOnly] =
    useState(initialOnSale);
  const [storeSlug, setStoreSlug] =
    useState(initialStore);
  const [brands, setBrands] = useState(initialBrands);
  const [availability, setAvailability] = useState(initialAvailability);
  const [brandSearch, setBrandSearch] = useState("");
  const [subcategories, setSubcategories] = useState(initialSubcategories);
  const [expandedCategory, setExpandedCategory] = useState(true);
  const [pageSize, setPageSize] =
    useState(initialPageSize);
  const [page, setPage] =
    useState(initialPage);

  // Responsive server pagination is authoritative on every viewport.
  // A saved URL limit must not force desktop-sized pages on mobile.
  useEffect(() => {
    function syncResponsivePageSize() {
      const width = window.innerWidth;
      const ideal = width <= 700 ? 6 : width <= 1180 ? 8 : 9;

      setPageSize((previous) => {
        if (previous === ideal) return previous;
        setPage(1);
        return ideal;
      });
    }

    syncResponsivePageSize();
    window.addEventListener("resize", syncResponsivePageSize);

    return () => {
      window.removeEventListener("resize", syncResponsivePageSize);
    };
  }, []);

  const [filtersOpen, setFiltersOpen] =
    useState(false);
  const [sortOpen, setSortOpen] =
    useState(false);
  const sortRef = useRef(null);

  const catalogueQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.catalogue(),
    queryFn: getMarketplaceCatalogue,
    initialData: initialCatalogueData,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const catalogueData =
    catalogueQuery.data || null;

  const catalogue =
    Array.isArray(catalogueData?.categories)
      ? catalogueData.categories
      : [];

  const catalogueLoading =
    catalogueQuery.isPending;

  const catalogueError =
    catalogueQuery.error
      ? marketplaceErrorMessage(
          catalogueQuery.error,
        )
      : "";

  const categoryPath = useMemo(
    () =>
      findCategoryPath(
        catalogue,
        categorySlug,
      ),
    [catalogue, categorySlug],
  );

  const selectedNode =
    categoryPath?.leafCategory ||
    categoryPath?.subcategory ||
    categoryPath?.category ||
    null;

  const categoryQuery =
    categoryPath?.category?.slug || "";

  const categoryHeroImage =
    categoryHeroImages[categoryQuery] || null;

  const subcategoryQuery =
    categoryPath?.subcategory?.slug || "";

  const leafCategoryQuery =
    categoryPath?.leafCategory?.slug || "";
  const hasSubcategorySelection = Boolean(subcategories);

  const selectedSort =
    sortOptions.find(
      (option) => option.value === sort,
    ) || sortOptions[0];

  const selectedPriceRange =
    priceRanges.find(
      (range) =>
        range.minimum === minimumPrice &&
        range.maximum === maximumPrice,
    ) || null;

  const activeFilterCount = [
    fulfilment,
    minimumPrice,
    maximumPrice,
    onSaleOnly,
    storeSlug,
    brands,
    availability,
    subcategories,
  ].filter(Boolean).length;

  const priceSummary =
    minimumPrice || maximumPrice
      ? minimumPrice && maximumPrice
        ? `Rwf ${Number(
            minimumPrice,
          ).toLocaleString()} to Rwf ${Number(
            maximumPrice,
          ).toLocaleString()}`
        : minimumPrice
          ? `From Rwf ${Number(
              minimumPrice,
            ).toLocaleString()}`
          : `Up to Rwf ${Number(
              maximumPrice,
            ).toLocaleString()}`
      : "Any price";

  const storeParams = useMemo(
    () => ({
      sort: "name",
      limit: 100,
    }),
    [],
  );

  const storesQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.stores(
        storeParams,
      ),
    queryFn: () =>
      listMarketplaceStores(
        storeParams,
      ),
    initialData: initialStoresData,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const storesData =
    storesQuery.data || null;

  const stores =
    Array.isArray(storesData?.stores)
      ? storesData.stores
      : [];

  const productParams = useMemo(
    () => ({
      search,
      category: categoryQuery,
      subcategory:
        hasSubcategorySelection ? undefined : subcategoryQuery || undefined,
      leafCategory:
        hasSubcategorySelection ? undefined : leafCategoryQuery || undefined,
      subcategories: subcategories || undefined,
      sort,
      fulfilment,
      minPrice: minimumPrice,
      maxPrice: maximumPrice,
      onSale:
        onSaleOnly || undefined,
      store:
        storeSlug || undefined,
      brands: brands || undefined,
      availability: availability || undefined,
      page,
      limit: pageSize,
    }),
    [
      search,
      categoryQuery,
      subcategoryQuery,
      leafCategoryQuery,
      hasSubcategorySelection,
      subcategories,
      sort,
      fulfilment,
      minimumPrice,
      maximumPrice,
      onSaleOnly,
      storeSlug,
      brands,
      availability,
      page,
      pageSize,
    ],
  );

  const productsQuery = useQuery({
    queryKey:
      marketplaceQueryKeys.products(
        productParams,
      ),
    queryFn: () =>
      listMarketplaceProducts(
        productParams,
      ),
    initialData:
      Number(initialProductData?.pagination?.limit) === pageSize &&
      Number(initialProductData?.pagination?.page) === page
        ? initialProductData
        : undefined,
    enabled:
      !catalogueLoading &&
      Boolean(categoryPath),
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const productData =
    productsQuery.data || null;

  const products =
    Array.isArray(productData?.products)
      ? productData.products
      : [];

  // Facets are computed by the public API across eligible category products,
  // not from the current nine product cards.
  const brandFacets = Array.isArray(productData?.facets?.brands)
    ? productData.facets.brands : [];
  const stockFacets = Array.isArray(productData?.facets?.availability)
    ? productData.facets.availability : [];
  const priceFacet = productData?.facets?.price || null;
  const priceMin = priceFacet ? Math.max(0, Math.floor(priceFacet.min)) : 0;
  const priceMax = priceFacet ? Math.max(priceMin + 1, Math.ceil(priceFacet.max)) : 1;
  const sliderMin = Math.min(priceMax, Math.max(priceMin, Number(minimumPrice || priceMin)));
  const sliderMax = Math.max(sliderMin, Math.min(priceMax, Number(maximumPrice || priceMax)));
  const selectedSubcategories = subcategories.split(",").filter(Boolean);
  const selectedBrands = brands.split(",").filter(Boolean);
  const selectedAvailability = availability.split(",").filter(Boolean);
  const availabilityOptions = [
    ["in_stock", "In stock"], ["low_stock", "Low stock"], ["out_of_stock", "Out of stock"],
  ];

  function toggleSubcategory(childLabel) {
    const parent = categoryPath?.category?.label;
    if (!parent) return;
    const key = `${parent}::${childLabel}`;
    const next = new Set(selectedSubcategories);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSubcategories([...next].sort().join(","));
    setPage(1);
  }

  function toggleFacet(value, selected, setter) {
    const next = selected.includes(value)
      ? selected.filter((entry) => entry !== value)
      : [...selected, value];
    setter(next.join(","));
    setPage(1);
  }

  const pagination = {
    page: Number(
      productData?.pagination?.page || page,
    ),
    limit: Number(
      productData?.pagination?.limit ||
        pageSize,
    ),
    total: Number(
      productData?.pagination?.total || 0,
    ),
    pages: Math.max(
      1,
      Number(
        productData?.pagination?.pages || 1,
      ),
    ),
    hasPreviousPage: Boolean(
      productData?.pagination
        ?.hasPreviousPage,
    ),
    hasNextPage: Boolean(
      productData?.pagination
        ?.hasNextPage,
    ),
  };

  const resultsLabel =
    pagination.total === 1
      ? "1 product"
      : `${pagination.total.toLocaleString()} products`;

  const pageNumbers = useMemo(
    () => pageNumbersFor(pagination),
    [
      pagination.page,
      pagination.pages,
    ],
  );

  const loading =
    productsQuery.isPending &&
    productsQuery.fetchStatus !== "idle";

  const error =
    productsQuery.error
      ? marketplaceErrorMessage(
          productsQuery.error,
        )
      : "";

  function loadCatalogue() {
    return catalogueQuery.refetch();
  }

  function loadProducts() {
    return productsQuery.refetch();
  }

  useEffect(() => {
    syncMarketplaceProductSnapshots(
      products,
    );
  }, [products]);

  useEffect(() => {
    const next = {};

    if (search) next.search = search;

    if (sort && sort !== "newest") {
      next.sort = sort;
    }

    if (fulfilment) {
      next.fulfilment = fulfilment;
    }

    if (minimumPrice) {
      next.minPrice = minimumPrice;
    }

    if (maximumPrice) {
      next.maxPrice = maximumPrice;
    }

    if (onSaleOnly) {
      next.onSale = "true";
    }

    if (storeSlug) {
      next.store = storeSlug;
    }
    if (brands) next.brands = brands;
    if (availability) next.availability = availability;
    if (subcategories) next.subcategories = subcategories;

    if (
      pageSize !== DEFAULT_CATEGORY_PAGE_SIZE
    ) {
      next.limit = String(pageSize);
    }

    if (page > 1) {
      next.page = String(page);
    }

    setSearchParams(next, {
      replace: true,
    });
  }, [
    search,
    sort,
    fulfilment,
    minimumPrice,
    maximumPrice,
    onSaleOnly,
    storeSlug,
    brands,
    availability,
    subcategories,
    pageSize,
    page,
    setSearchParams,
  ]);

  useEffect(() => {
    if (!sortOpen) return undefined;

    function closeSort(event) {
      if (
        sortRef.current &&
        !sortRef.current.contains(event.target)
      ) {
        setSortOpen(false);
      }
    }

    function closeSortOnEscape(event) {
      if (event.key === "Escape") {
        setSortOpen(false);
      }
    }

    document.addEventListener(
      "pointerdown",
      closeSort,
    );
    document.addEventListener(
      "keydown",
      closeSortOnEscape,
    );

    return () => {
      document.removeEventListener(
        "pointerdown",
        closeSort,
      );
      document.removeEventListener(
        "keydown",
        closeSortOnEscape,
      );
    };
  }, [sortOpen]);

  useEffect(() => {
    if (!filtersOpen) return undefined;

    const previousOverflow =
      document.body.style.overflow;

    document.body.style.overflow =
      "hidden";

    function closeOnEscape(event) {
      if (event.key === "Escape") {
        setFiltersOpen(false);
      }
    }

    document.addEventListener(
      "keydown",
      closeOnEscape,
    );

    return () => {
      document.body.style.overflow =
        previousOverflow;

      document.removeEventListener(
        "keydown",
        closeOnEscape,
      );
    };
  }, [filtersOpen]);

  useEffect(() => {
    setPage(1);
    setSubcategories("");
    setExpandedCategory(true);
  }, [categorySlug]);

  function scrollToProducts() {
    window.requestAnimationFrame(() => {
      document
        .getElementById(
          "marketplace-category-products",
        )
        ?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
    });
  }

  function submitSearch(event) {
    event.preventDefault();
    setPage(1);
    setSearch(cleanString(searchInput));
    scrollToProducts();
  }

  function choosePriceRange(range) {
    setPage(1);
    setMinimumPrice(range.minimum);
    setMaximumPrice(range.maximum);
  }

  function goToPage(nextPage) {
    const targetPage = Math.max(
      1,
      Math.min(
        pagination.pages,
        Number(nextPage || 1),
      ),
    );

    if (targetPage === pagination.page) {
      return;
    }

    setPage(targetPage);
    scrollToProducts();
  }

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setSort("newest");
    setFulfilment("");
    setMinimumPrice("");
    setMaximumPrice("");
    setOnSaleOnly(false);
    setStoreSlug("");
    setBrands("");
    setAvailability("");
    setSubcategories("");
    setBrandSearch("");
    setPageSize(
      typeof window === "undefined" ? DEFAULT_CATEGORY_PAGE_SIZE :
        window.innerWidth <= 700 ? 6 :
        window.innerWidth <= 1180 ? 8 : DEFAULT_CATEGORY_PAGE_SIZE,
    );
    setPage(1);
    setFiltersOpen(false);
  }

  if (catalogueLoading) {
    return (
      <div className="storvex-landing storvex-marketplace svx-category-route">
        <MarketplaceHeader />

        <main className="svx-category-page">
          <div className="svx-category-page__loading">
            <LoadingProducts />
          </div>
        </main>

        <MarketplaceFooter showCta={false} />
      </div>
    );
  }

  if (catalogueError) {
    return (
      <div className="storvex-landing storvex-marketplace svx-category-route">
        <MarketplaceHeader />

        <main className="svx-category-page">
          <div className="svx-commerce-state">
            <RefreshCw size={30} />
            <h1>Categories are unavailable</h1>
            <p>{catalogueError}</p>

            <button
              type="button"
              onClick={loadCatalogue}
            >
              Try again
            </button>
          </div>
        </main>

        <MarketplaceFooter showCta={false} />
      </div>
    );
  }

  if (!categoryPath) {
    return (
      <div className="storvex-landing storvex-marketplace svx-category-route">
        <MarketplaceHeader />

        <main className="svx-category-page">
          <div className="svx-commerce-state">
            <PackageSearch size={34} />
            <h1>Category not found</h1>
            <p>
              This Marketplace category does not
              exist.
            </p>

            <Link to="/marketplace/shop">
              Browse all products
            </Link>
          </div>
        </main>

        <MarketplaceFooter showCta={false} />
      </div>
    );
  }

  return (
    <div className="storvex-landing storvex-marketplace svx-category-route">
      <MarketplaceHeader />

      <main className="svx-category-page">
        <header className="svx-category-page__hero">
          <div className="svx-category-page__hero-inner">
            <nav
              className="svx-category-breadcrumbs"
              aria-label="Breadcrumb"
            >
              <Link to="/marketplace">
                <Home size={14} />
                Marketplace
              </Link>

              {categoryPath.breadcrumbs.map(
                (item, index) => (
                  <span key={item.key}>
                    <ChevronRight size={14} />

                    {index ===
                    categoryPath.breadcrumbs.length -
                      1 ? (
                      <strong>
                        {item.label}
                      </strong>
                    ) : (
                      <Link
                        to={`/marketplace/category/${encodeURIComponent(
                          item.slug,
                        )}`}
                      >
                        {item.label}
                      </Link>
                    )}
                  </span>
                ),
              )}
            </nav>

            {serverIntro || (
            <div className="svx-category-page__intro">
              {categoryHeroImage ? (
                <div className="svx-category-page__hero-media">
                  <img
                    src={categoryHeroImage}
                    alt=""
                    aria-hidden="true"
                  />
                </div>
              ) : null}

              <div className="svx-category-page__intro-copy">
                <span>
                  {categoryPath.category.label}
                </span>

                <h1>{selectedNode.label}</h1>

                <p>
                  {selectedNode.description ||
                    categoryPath.category
                      .description}
                </p>
              </div>

              <form
                className="svx-shop-search"
                onSubmit={submitSearch}
              >
                <Search size={18} />

                <input
                  value={searchInput}
                  onChange={(event) =>
                    setSearchInput(
                      event.target.value,
                    )
                  }
                  placeholder={`Search ${selectedNode.label.toLowerCase()}`}
                  aria-label={`Search ${selectedNode.label}`}
                />

                <button type="submit">
                  Search
                </button>
              </form>
            </div>
            )}

            {serverIntro ? (
              <form
                className="svx-shop-search svx-category-seo-search"
                onSubmit={submitSearch}
              >
                <Search size={18} />
                <input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder={`Search ${selectedNode.label.toLowerCase()}`}
                  aria-label={`Search ${selectedNode.label}`}
                />
                <button type="submit">Search</button>
              </form>
            ) : null}

          </div>
        </header>

        <section
          id="marketplace-category-products"
          className="svx-shop-catalogue svx-category-page__catalogue"
        >
          <div className="svx-shop-catalogue-head">
            <div>
              <h2>Available products</h2>

              <p>
                {loading
                  ? "Loading products..."
                  : resultsLabel}
              </p>
            </div>

            <div className="svx-shop-catalogue-actions">
              <button
                type="button"
                className="svx-shop-filter-trigger"
                onClick={() =>
                  setFiltersOpen(true)
                }
                aria-expanded={filtersOpen}
              >
                <Settings2 size={17} />
                Filters

                {activeFilterCount > 0 ? (
                  <b>{activeFilterCount}</b>
                ) : null}
              </button>

              <div
                ref={sortRef}
                className="svx-shop-sort"
              >
                <span>Sort</span>

                <button
                  type="button"
                  className="svx-shop-sort-trigger"
                  onClick={() =>
                    setSortOpen(
                      (current) => !current,
                    )
                  }
                  aria-haspopup="listbox"
                  aria-expanded={sortOpen}
                >
                  <span>
                    {selectedSort.label}
                  </span>

                  <ChevronDown size={16} />
                </button>

                {sortOpen ? (
                  <div
                    className="svx-shop-sort-menu"
                    role="listbox"
                    aria-label="Sort products"
                  >
                    {sortOptions.map(
                      (option) => {
                        const isSelected =
                          option.value === sort;

                        return (
                          <button
                            type="button"
                            key={option.value}
                            className={
                              isSelected
                                ? "is-selected"
                                : ""
                            }
                            role="option"
                            aria-selected={
                              isSelected
                            }
                            onClick={() => {
                              setPage(1);
                              setSort(
                                option.value,
                              );
                              setSortOpen(false);
                            }}
                          >
                            <span>
                              {option.label}
                            </span>

                            {isSelected ? (
                              <Check size={15} />
                            ) : null}
                          </button>
                        );
                      },
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div
            className={cx(
              "svx-shop-layout",
              "svx-category-page__layout",
              filtersOpen &&
                "is-filter-open",
            )}
          >
            {filtersOpen ? (
              <button
                type="button"
                className="svx-shop-filter-backdrop"
                onClick={() =>
                  setFiltersOpen(false)
                }
                aria-label="Close filters"
              />
            ) : null}

            <aside
              className="svx-shop-filters svx-category-page__filters"
              role="dialog"
              aria-modal={filtersOpen ? "true" : undefined}
              aria-label="Product filters"
              aria-hidden={!filtersOpen && undefined}
            >
              <div className="svx-shop-filters-head svx-shop-filters-head--reference">
                <strong>Filters</strong>
                <div className="svx-shop-filters-head-actions">
                  <button type="button" className="svx-shop-clear-top" onClick={clearFilters}>Clear all</button>
                  <button type="button" className="svx-shop-close-mobile" onClick={() => setFiltersOpen(false)} aria-label="Close filters"><X size={18}/></button>
                </div>
              </div>

              <section className="svx-shop-filter-section svx-shop-facet-section svx-category-filter-navigation">
                <h3>Category</h3>
                <label className="svx-shop-facet-option">
                  <input type="checkbox" checked={selectedSubcategories.length === 0 && !categoryPath.subcategory} onChange={() => { setSubcategories(""); setPage(1); if (categoryPath.subcategory) window.location.assign(`/marketplace/category/${categoryPath.category.slug}`); }} />
                  <span>All {categoryPath.category.label}</span>
                  <b>{pagination.total.toLocaleString()}</b>
                </label>
                <div className="svx-shop-facet-category-group">
                  <div className="svx-shop-facet-category-line">
                    <span className="svx-category-facet-label">{categoryPath.category.label} sections</span>
                    <button type="button" className="svx-shop-facet-expand" aria-label={`${expandedCategory ? "Collapse" : "Expand"} subcategories`} aria-expanded={expandedCategory} onClick={() => setExpandedCategory((open) => !open)}><ChevronDown size={14}/></button>
                  </div>
                  {expandedCategory ? (
                    <div className="svx-shop-facet-subcategories" aria-label="Subcategories">
                      {(categoryPath.category.children || []).map((item) => {
                        const key = `${categoryPath.category.label}::${item.label}`;
                        return (
                          <label className="svx-shop-facet-option svx-shop-facet-subcategory-option" key={item.key}>
                            <input type="checkbox" checked={selectedSubcategories.includes(key) || (!selectedSubcategories.length && categoryPath.subcategory?.slug === item.slug)} onChange={() => toggleSubcategory(item.label)} />
                            <span>{item.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </section>

              <section className="svx-shop-filter-section svx-shop-facet-section svx-category-filter-facets">
                <h3>Availability</h3>
                {availabilityOptions.map(([value, label]) => (
                  <label key={value} className="svx-shop-facet-option">
                    <input type="checkbox" checked={selectedAvailability.includes(value)} onChange={() => toggleFacet(value, selectedAvailability, setAvailability)}/>
                    <span>{label}</span>
                    <b>{(stockFacets.find((item) => item.value === value)?.count ?? 0).toLocaleString()}</b>
                  </label>
                ))}
              </section>

              {brandFacets.length > 0 ? (
                <section className="svx-shop-filter-section svx-category-filter-facets">
                  <h3>Brand</h3>
                  <div className="svx-category-brand-search">
                    <Search size={16} aria-hidden="true" />
                    <input type="search" value={brandSearch}
                      onChange={(event) => setBrandSearch(event.target.value)}
                      placeholder="Search brands" aria-label="Search brands" />
                  </div>
                  {brandFacets
                    .filter((item) => item.label.toLowerCase().includes(brandSearch.trim().toLowerCase()))
                    .map((item) => (
                      <label key={item.value} className="svx-shop-facet-option">
                        <input type="checkbox"
                          checked={selectedBrands.includes(item.value)}
                          onChange={() => toggleFacet(item.value, selectedBrands, setBrands)} />
                        <span>{item.label}</span>
                        <b>{item.count.toLocaleString()}</b>
                      </label>
                    ))}
                </section>
              ) : null}

              <section className="svx-shop-filter-section svx-shop-price-section">
                <div className="svx-shop-filter-title">
                  <h3>Price</h3>
                  <span>{priceSummary}</span>
                </div>

                {priceFacet ? (
                  <div className="svx-shop-range" aria-label="Price range slider">
                    <input type="range" min={priceMin} max={priceMax} step="1" value={sliderMin} aria-label="Minimum price slider" onChange={(event) => {
                      setPage(1);
                      const value = Number(event.target.value);
                      setMinimumPrice(value === priceMin ? "" : String(value));
                      if (value > sliderMax) setMaximumPrice(String(value));
                    }}/>
                    <input type="range" min={priceMin} max={priceMax} step="1" value={sliderMax} aria-label="Maximum price slider" onChange={(event) => {
                      setPage(1);
                      const value = Number(event.target.value);
                      setMaximumPrice(value === priceMax ? "" : String(value));
                      if (value < sliderMin) setMinimumPrice(String(value));
                    }}/>
                  </div>
                ) : <p className="svx-shop-facet-note">Price slider is available when products use one currency.</p>}

                <div className="svx-shop-price-control">
                  <label>
                    <span>Minimum</span>

                    <div className="svx-shop-money-input">
                      <b>{priceFacet?.currency || "Price"}</b>

                      <input
                        type="number"
                        min="0"
                        step="1000"
                        inputMode="numeric"
                        value={minimumPrice}
                        onChange={(event) => {
                          setPage(1);
                          setMinimumPrice(
                            event.target.value,
                          );
                        }}
                        placeholder="0"
                        aria-label="Minimum price"
                      />
                    </div>
                  </label>

                  <span className="svx-shop-price-divider">
                    to
                  </span>

                  <label>
                    <span>Maximum</span>

                    <div className="svx-shop-money-input">
                      <b>{priceFacet?.currency || "Price"}</b>

                      <input
                        type="number"
                        min="0"
                        step="1000"
                        inputMode="numeric"
                        value={maximumPrice}
                        onChange={(event) => {
                          setPage(1);
                          setMaximumPrice(
                            event.target.value,
                          );
                        }}
                        placeholder="Any"
                        aria-label="Maximum price"
                      />
                    </div>
                  </label>
                </div>

                {priceFacet?.currency === "RWF" ? <div className="svx-shop-price-presets">
                  {priceRanges.map((range) => (
                    <button
                      type="button"
                      key={range.label}
                      className={
                        selectedPriceRange?.label ===
                        range.label
                          ? "is-active"
                          : ""
                      }
                      onClick={() =>
                        choosePriceRange(range)
                      }
                    >
                      {range.label}
                    </button>
                  ))}
                </div> : null}
              </section>

              <section className="svx-shop-filter-section">
                <h3>Receive your order</h3>

                {[
                  {
                    value: "",
                    label:
                      "Pickup or delivery",
                  },
                  {
                    value: "pickup",
                    label: "Pickup",
                  },
                  {
                    value: "delivery",
                    label: "Delivery",
                  },
                ].map((option) => (
                  <label
                    className="svx-shop-choice"
                    key={
                      option.value ||
                      "all-fulfilment"
                    }
                  >
                    <input
                      type="radio"
                      name="category-delivery"
                      checked={
                        fulfilment ===
                        option.value
                      }
                      onChange={() => {
                        setPage(1);
                        setFulfilment(
                          option.value,
                        );
                      }}
                    />

                    <span>{option.label}</span>
                  </label>
                ))}
              </section>

              <section className="svx-shop-filter-section">
                <h3>Offers</h3>

                <label className="svx-shop-choice">
                  <input
                    type="checkbox"
                    checked={onSaleOnly}
                    onChange={(event) => {
                      setPage(1);
                      setOnSaleOnly(
                        event.target.checked,
                      );
                    }}
                  />

                  <span>On sale</span>
                </label>
              </section>

              {stores.length > 0 ? (
                <section className="svx-shop-filter-section">
                  <h3>Store</h3>

                  <label className="svx-category-store-filter">
                    <Store size={15} />

                    <select
                      value={storeSlug}
                      onChange={(event) => {
                        setPage(1);
                        setStoreSlug(
                          event.target.value,
                        );
                      }}
                      aria-label="Filter by store"
                    >
                      <option value="">
                        All stores
                      </option>

                      {stores.map((storeItem) => (
                        <option
                          key={storeItem.slug}
                          value={storeItem.slug}
                        >
                          {storeItem.name}
                        </option>
                      ))}
                    </select>

                    <ChevronDown size={15} />
                  </label>
                </section>
              ) : null}

              <div className="svx-shop-filter-actions">
                {activeFilterCount > 0 ||
                search ? (
                  <button
                    type="button"
                    className="svx-shop-clear"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                ) : (
                  <span
                    className="svx-shop-filter-actions__spacer"
                    aria-hidden="true"
                  />
                )}

                <button
                  type="button"
                  className="svx-shop-view-results"
                  onClick={() =>
                    setFiltersOpen(false)
                  }
                >
                  View products
                </button>
              </div>
            </aside>

            <div className="svx-shop-results">
              {loading ? (
                <LoadingProducts />
              ) : null}

              {!loading && error ? (
                <div className="svx-commerce-state">
                  <RefreshCw size={30} />
                  <h2>
                    Products are unavailable
                  </h2>
                  <p>{error}</p>

                  <button
                    type="button"
                    onClick={loadProducts}
                  >
                    Try again
                  </button>
                </div>
              ) : null}

              {!loading &&
              !error &&
              products.length === 0 ? (
                <div className="svx-commerce-state">
                  <PackageSearch size={34} />
                  <h2>
                    {search || activeFilterCount > 0
                      ? "No matching products found"
                      : "No products are listed in this category yet"}
                  </h2>
                  <p>
                    {search || activeFilterCount > 0
                      ? "Try another search or clear the filters."
                      : "Browse Marketplace or check another category."}
                  </p>

                  {search || activeFilterCount > 0 ? (
                    <button type="button" onClick={clearFilters}>
                      Clear filters
                    </button>
                  ) : (
                    <Link to="/marketplace">Browse Marketplace</Link>
                  )}
                </div>
              ) : null}

              {!loading &&
              !error &&
              products.length > 0 ? (
                <>
                  <div className="svx-commerce-product-grid">
                    {products.map(
                      (product) => (
                        <ProductCard
                          key={`${product.seller.slug}-${product.slug}`}
                          product={product}
                        />
                      ),
                    )}
                  </div>

                  {pagination.pages > 1 ? (
                    <nav
                      className="svx-marketplace-pagination"
                      aria-label="Product pages"
                    >
                      <button
                        type="button"
                        disabled={
                          !pagination
                            .hasPreviousPage
                        }
                        onClick={() =>
                          goToPage(
                            pagination.page - 1,
                          )
                        }
                      >
                        Previous
                      </button>

                      <span className="svx-marketplace-pagination-summary">
                        Showing{" "}
                        {(
                          (pagination.page - 1) *
                            pagination.limit +
                          1
                        ).toLocaleString()}
                        –
                        {Math.min(
                          pagination.page *
                            pagination.limit,
                          pagination.total,
                        ).toLocaleString()}{" "}
                        of{" "}
                        {pagination.total.toLocaleString()}{" "}
                        products
                      </span>

                      <div className="svx-marketplace-pagination-pages">
                        {pageNumbers.map(
                          (
                            pageNumber,
                            index,
                          ) => {
                            const previous =
                              pageNumbers[
                                index - 1
                              ];

                            return (
                              <span
                                key={
                                  pageNumber
                                }
                              >
                                {previous &&
                                pageNumber -
                                  previous >
                                  1 ? (
                                  <i>…</i>
                                ) : null}

                                <button
                                  type="button"
                                  className={
                                    pageNumber ===
                                    pagination.page
                                      ? "is-active"
                                      : ""
                                  }
                                  aria-current={
                                    pageNumber ===
                                    pagination.page
                                      ? "page"
                                      : undefined
                                  }
                                  onClick={() =>
                                    goToPage(
                                      pageNumber,
                                    )
                                  }
                                >
                                  {pageNumber}
                                </button>
                              </span>
                            );
                          },
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={
                          !pagination.hasNextPage
                        }
                        onClick={() =>
                          goToPage(
                            pagination.page + 1,
                          )
                        }
                      >
                        Next
                      </button>

                    </nav>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>
        </section>
      </main>

      <section className="svx-category-trust-strip">
        <div>
          <span>
            <ShieldCheck size={22} />
            <b>Genuine products</b>
            <small>
              Products from verified local stores
            </small>
          </span>

          <span>
            <Tags size={22} />
            <b>Clear pricing</b>
            <small>
              Compare normal and sale prices
            </small>
          </span>

          <span>
            <Truck size={22} />
            <b>Pickup or delivery</b>
            <small>
              Choose how to receive your order
            </small>
          </span>

          <span>
            <RotateCcw size={22} />
            <b>Direct store support</b>
            <small>
              Confirm details with the seller
            </small>
          </span>
        </div>
      </section>

      <MarketplaceFooter showCta={false} />
    </div>
  );
}
