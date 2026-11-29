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
  PackageSearch,
  RefreshCw,
  Search,
  Settings2,
  X,
} from "lucide-react";
import {
  useLocation,
  useSearchParams,
} from "react-router-dom";

import {
  listMarketplaceProducts,
} from "../../services/marketplaceApi";
import {
  marketplaceQueryKeys,
} from "../../lib/marketplaceQueryKeys";
import {
  syncMarketplaceProductSnapshots,
} from "./marketplaceCustomerStore";
import MarketplaceFeaturedStores from "./MarketplaceFeaturedStores";
import {
  LoadingProducts,
  MarketplaceFooter,
  MarketplaceHeader,
  ProductCard,
} from "./MarketplaceHome";

import "../public/LandingPage.css";
import "./MarketplacePublic.css";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceShopPolish.css";

const SHOP_PAGE_SIZE = 9;

const sortOptions = [
  { value: "relevance", label: "Best match" },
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

const shopCategories = [
  {
    value: "Electronics",
    label: "Electronics",
    subcategories: [
      "Phones",
      "Laptops",
      "Computers",
      "Televisions",
      "Accessories",
    ],
  },
  {
    value: "Hardware / Quincaillerie",
    label: "Hardware",
    subcategories: [
      "Building materials",
      "Construction materials",
      "Tools",
      "Plumbing",
      "Paint",
    ],
  },
  {
    value: "Home & kitchen materials",
    label: "Home & kitchen",
    subcategories: [
      "Kitchen",
      "Cookware",
      "Tiles",
      "Sinks",
    ],
  },
  {
    value: "Lighting",
    label: "Lighting",
    subcategories: [
      "Bulbs",
      "LED",
    ],
  },
  {
    value: "Spare parts",
    label: "Spare parts",
    subcategories: [
      "Auto parts",
      "Replacement parts",
    ],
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

function releasePageScrollLock() {
  const body = document.body;
  const root = document.documentElement;

  body.style.removeProperty("overflow");
  body.style.removeProperty("overflow-y");
  body.style.removeProperty("position");
  body.style.removeProperty("inset");
  body.style.removeProperty("width");

  root.style.removeProperty("overflow");
  root.style.removeProperty("overflow-y");

  body.classList.remove(
    "overflow-hidden",
    "modal-open",
    "drawer-open",
    "menu-open",
    "no-scroll",
  );

  root.classList.remove(
    "overflow-hidden",
    "modal-open",
    "drawer-open",
    "menu-open",
    "no-scroll",
  );
}

export default function MarketplaceShop() {
  const location = useLocation();

  const [searchParams, setSearchParams] =
    useSearchParams();

  useEffect(() => {
    releasePageScrollLock();
  }, []);

  const initialSearch = cleanString(
    searchParams.get("search"),
  );
  const initialCategory = cleanString(
    searchParams.get("category"),
  );
  const initialSubcategory = cleanString(
    searchParams.get("subcategory"),
  );
  const initialSort =
    cleanString(searchParams.get("sort")) ||
    (initialSearch ? "relevance" : "newest");
  const initialFulfilment = cleanString(
    searchParams.get("fulfilment"),
  );
  const initialMinimumPrice = cleanString(
    searchParams.get("minPrice"),
  );
  const initialMaximumPrice = cleanString(
    searchParams.get("maxPrice"),
  );
  const initialBrands = cleanString(searchParams.get("brands"));
  const initialAvailability = cleanString(searchParams.get("availability"));
  const initialOnSale =
    searchParams.get("onSale") === "true";
  const initialPage = Math.max(
    1,
    Number.parseInt(
      searchParams.get("page") || "1",
      10,
    ) || 1,
  );

  const [searchInput, setSearchInput] =
    useState(initialSearch);
  const [search, setSearch] =
    useState(initialSearch);
  const [category, setCategory] =
    useState(initialCategory);
  const [subcategory, setSubcategory] =
    useState(initialSubcategory);
  const [sort, setSort] =
    useState(initialSort);
  const [fulfilment, setFulfilment] =
    useState(initialFulfilment);
  const [minimumPrice, setMinimumPrice] =
    useState(initialMinimumPrice);
  const [maximumPrice, setMaximumPrice] =
    useState(initialMaximumPrice);
  const [shopStore, setShopStore] = useState(cleanString(searchParams.get("shopStore")));
  const [brands, setBrands] = useState(initialBrands);
  const [availability, setAvailability] = useState(initialAvailability);
  const [brandSearch, setBrandSearch] = useState("");
  const [multiCategories, setMultiCategories] = useState(cleanString(searchParams.get("categories")));
  const [multiSubcategories, setMultiSubcategories] = useState(cleanString(searchParams.get("subcategories")));
  const selectedCategories = multiCategories.split(",").filter(Boolean);
  const selectedSubcategories = multiSubcategories.split(",").filter(Boolean);
  const multiCategorySet = new Set(selectedCategories);
  const multiSubcategorySet = new Set(selectedSubcategories);

  const [onSaleOnly, setOnSaleOnly] =
    useState(initialOnSale);
  const [page, setPage] =
    useState(initialPage);
  const [filtersOpen, setFiltersOpen] =
    useState(false);
  const [sortOpen, setSortOpen] =
    useState(false);

  const sortRef = useRef(null);
  const syncingFromUrlRef = useRef(false);

  const [
    expandedCategory,
    setExpandedCategory,
  ] = useState(initialCategory);

  const selectedCategory = useMemo(
    () =>
      shopCategories.find(
        (item) => item.value === category,
      ) || null,
    [category],
  );

  const productParams = useMemo(
    () => ({
      search,
      shopStore,
      category,
      subcategory,
      categories: multiCategories,
      subcategories: multiSubcategories,
      sort,
      fulfilment,
      minPrice: minimumPrice,
      maxPrice: maximumPrice,
      onSale: onSaleOnly || undefined,
      brands,
      availability,
      page,
      limit: SHOP_PAGE_SIZE,
    }),
    [
      search,
      shopStore,
      category,
      subcategory,
      multiCategories,
      multiSubcategories,
      sort,
      fulfilment,
      minimumPrice,
      maximumPrice,
      onSaleOnly,
      brands,
      availability,
      page,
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

  const facets = productData?.facets || null;
  const storeFacets = Array.isArray(facets?.stores) ? facets.stores : [];
  const brandFacets = Array.isArray(facets?.brands) ? facets.brands : [];
  const categoryFacets = Array.isArray(facets?.categories) ? facets.categories : [];
  const stockFacets = Array.isArray(facets?.availability) ? facets.availability : [];
  const chosenBrands = brands.split(",").filter(Boolean);
  const chosenStock = availability.split(",").filter(Boolean);
  const priceFacet = facets?.price || null;
  const priceMin = priceFacet ? Math.max(0, Math.floor(priceFacet.min)) : 0;
  const priceMax = priceFacet ? Math.max(priceMin + 1, Math.ceil(priceFacet.max)) : 1;
  const sliderMin = Math.min(priceMax, Math.max(priceMin, Number(minimumPrice || priceMin)));
  const sliderMax = Math.max(sliderMin, Math.min(priceMax, Number(maximumPrice || priceMax)));
  const categoryCount = (value) => categoryFacets.find((item) => item.value === value)?.count;
  const stockCount = (value) => stockFacets.find((item) => item.value === value)?.count;

  const pagination = {
    page: Number(
      productData?.pagination?.page || page,
    ),
    limit: Number(
      productData?.pagination?.limit ||
        SHOP_PAGE_SIZE,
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

  const loading =
    productsQuery.isPending;

  const error =
    productsQuery.error
      ? marketplaceErrorMessage(
          productsQuery.error,
        )
      : "";

  function loadProducts() {
    return productsQuery.refetch();
  }

  useEffect(() => {
    syncMarketplaceProductSnapshots(
      products,
    );
  }, [products]);

  /*
   * The header changes categories while staying on /marketplace/shop.
   * Keep this mounted page synchronized with those URL changes.
   */
  useEffect(() => {
    syncingFromUrlRef.current = true;

    const params = new URLSearchParams(
      location.search,
    );

    const nextSearch = cleanString(params.get("search"));
    setSearch(nextSearch); setSearchInput(nextSearch);
    setSort(cleanString(params.get("sort")) || (nextSearch ? "relevance" : "newest"));
    setShopStore(cleanString(params.get("shopStore")));
    setFulfilment(cleanString(params.get("fulfilment")));
    setMinimumPrice(cleanString(params.get("minPrice")));
    setMaximumPrice(cleanString(params.get("maxPrice")));
    setOnSaleOnly(params.get("onSale") === "true");
    const nextCategory = cleanString(
      params.get("category"),
    );
    const nextSubcategory = cleanString(
      params.get("subcategory"),
    );
  const nextBrands = cleanString(params.get("brands"));
    const nextAvailability = cleanString(params.get("availability"));
    const nextPage = Math.max(
      1,
      Number.parseInt(
        params.get("page") || "1",
        10,
      ) || 1,
    );

    setCategory((current) =>
      current === nextCategory
        ? current
        : nextCategory,
    );

    setSubcategory((current) =>
      current === nextSubcategory
        ? current
        : nextSubcategory,
    );

    setExpandedCategory((current) =>
      current === nextCategory
        ? current
        : nextCategory,
    );

    const nextCategories = cleanString(params.get("categories"));
    const nextSubcategories = cleanString(params.get("subcategories"));
    setMultiCategories((current) => current === nextCategories ? current : nextCategories);
    setMultiSubcategories((current) => current === nextSubcategories ? current : nextSubcategories);
    setBrands((current) => current === nextBrands ? current : nextBrands);
    setAvailability((current) => current === nextAvailability ? current : nextAvailability);

    setPage((current) =>
      current === nextPage
        ? current
        : nextPage,
    );
  }, [location.search]);

  useEffect(() => {
    if (syncingFromUrlRef.current) {
      syncingFromUrlRef.current = false;
      return;
    }

    const next = {};

    if (search) next.search = search;
    if (shopStore) next.shopStore = shopStore;
    if (category) next.category = category;
    if (subcategory) {
      next.subcategory = subcategory;
    }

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
    if (multiCategories) next.categories = multiCategories;
    if (multiSubcategories) next.subcategories = multiSubcategories;
    if (brands) next.brands = brands;
    if (availability) next.availability = availability;

    if (page > 1) {
      next.page = String(page);
    }

    setSearchParams(next, {
      replace: true,
    });
  }, [
    search,
    shopStore,
    category,
    subcategory,
    sort,
    fulfilment,
    minimumPrice,
    maximumPrice,
    onSaleOnly,
    multiCategories,
    multiSubcategories,
    brands,
    availability,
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

  const resultsLabel =
    pagination.total === 1
      ? "1 product"
      : `${pagination.total.toLocaleString()} products`;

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

  const priceCurrency = priceFacet?.currency || "";
  const priceSummary =
    minimumPrice || maximumPrice
      ? minimumPrice && maximumPrice
        ? `${priceCurrency || "Price"} ${Number(
            minimumPrice,
          ).toLocaleString()} to ${priceCurrency || "Price"} ${Number(
            maximumPrice,
          ).toLocaleString()}`
        : minimumPrice
          ? `From ${priceCurrency || "Price"} ${Number(
              minimumPrice,
            ).toLocaleString()}`
          : `Up to ${priceCurrency || "Price"} ${Number(
              maximumPrice,
            ).toLocaleString()}`
      : "Any price";

  const activeFilterCount = [
    shopStore,
    category,
    subcategory,
    ...selectedCategories,
    ...selectedSubcategories,
    fulfilment,
    minimumPrice,
    maximumPrice,
    onSaleOnly,
    ...chosenBrands,
    ...chosenStock,
  ].filter(Boolean).length;

  const pageNumbers = useMemo(() => {
    const totalPages = Math.max(
      1,
      pagination.pages,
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
      .sort(
        (left, right) => left - right,
      );
  }, [
    pagination.page,
    pagination.pages,
  ]);

  function scrollToProducts() {
    window.requestAnimationFrame(() => {
      document
        .getElementById(
          "marketplace-shop-products",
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
    setSort(cleanString(searchInput)?"relevance":"newest");
    scrollToProducts();
  }

  function chooseAllProducts() {
    setMultiCategories("");
    setMultiSubcategories("");
    setPage(1);
    setCategory("");
    setSubcategory("");
    setExpandedCategory("");
  }

  function changeVisibleCategory(event) {
    const nextCategory = cleanString(
      event.target.value,
    );

    setPage(1);
    setMultiCategories("");
    setMultiSubcategories("");
    setCategory(nextCategory);
    setSubcategory("");
    setExpandedCategory(nextCategory);
    setFiltersOpen(false);
  }

  function chooseCategory(item) {
    const usesMobileFilters =
      window.matchMedia(
        "(max-width: 900px)",
      ).matches;

    setPage(1);

    if (category !== item.value) {
      setCategory(item.value);
      setSubcategory("");
    }

    if (usesMobileFilters) {
      setExpandedCategory((current) =>
        current === item.value
          ? ""
          : item.value,
      );
    } else {
      setExpandedCategory("");
    }
  }

  function chooseSubcategory(
    categoryValue,
    value,
  ) {
    setPage(1);
    setCategory(categoryValue);
    setSubcategory(value);
    setExpandedCategory(categoryValue);
    setFiltersOpen(false);
  }

  // Multi-select category facets: category and subcategory choices are
  // independent OR choices, while other filter groups narrow results.
  function toggleShopCategory(value) {
    setCategory("");
    setSubcategory("");
    setPage(1);
    const next = new Set(selectedCategories);
    if (next.has(value) || category === value) next.delete(value);
    else next.add(value);
    setMultiCategories([...next].sort().join(","));
    setExpandedCategory(value);
  }

  function toggleShopSubcategory(parent, child) {
    setCategory("");
    setSubcategory("");
    setPage(1);
    const key = `${parent}::${child}`;
    const next = new Set(selectedSubcategories);
    if (next.has(key) || (category === parent && subcategory === child)) next.delete(key);
    else next.add(key);
    setMultiSubcategories([...next].sort().join(","));
    setExpandedCategory(parent);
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

  function toggleFacet(value, chosen, setter) {
    const next = new Set(chosen);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setPage(1);
    setter([...next].sort().join(","));
  }

  function clearFilters(preserveSearch = false) {
    if (preserveSearch !== true) {setSearchInput("");setSearch("");}
    setShopStore("");
    setCategory("");
    setSubcategory("");
    setMultiCategories("");
    setMultiSubcategories("");
    setExpandedCategory("");
    setSort(preserveSearch === true && search ? "relevance" : "newest");
    setFulfilment("");
    setMinimumPrice("");
    setMaximumPrice("");
    setOnSaleOnly(false);
    setBrands("");
    setAvailability("");
    setBrandSearch("");
    setPage(1);
    setFiltersOpen(false);
  }

  return (
    <div className="storvex-landing storvex-marketplace">
      <MarketplaceHeader />

      <main className="svx-shop">
        {!search ? <MarketplaceFeaturedStores /> : null}

        <section
          id="marketplace-shop-products"
          className="svx-shop-catalogue"
        >
          <div className="svx-shop-catalogue-head">
            <div>
              <h2>
                {search ? `Results for “${search}”` : (subcategory || selectedCategory?.label || "Products")}
              </h2>

              <p>
                {loading
                  ? "Loading products..."
                  : resultsLabel}
              </p>
              {!loading && !error && productData?.searchInfo?.approximateOnly ? <p role="status">Showing similar matches for “{search}”. Check the spelling or refine your search.</p> : null}
            </div>

            <div className="svx-shop-catalogue-actions">
              <label className="svx-shop-category-switcher">
                <span>Category</span>

                <span className="svx-shop-category-switcher__control">
                  <select
                    value={category}
                    onChange={changeVisibleCategory}
                    aria-label="Choose a product category"
                  >
                    <option value="">
                      All products
                    </option>

                    {shopCategories.map((item) => (
                      <option
                        key={item.value}
                        value={item.value}
                      >
                        {item.label}
                      </option>
                    ))}
                  </select>

                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                  />
                </span>
              </label>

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

                  <ChevronDown
                    size={16}
                    aria-hidden="true"
                  />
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
                              <Check
                                size={15}
                                aria-hidden="true"
                              />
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
              className="svx-shop-filters"
              aria-label="Product filters"
            >
              <div className="svx-shop-filters-head svx-shop-filters-head--reference">
                <strong>Filters</strong>
                <div className="svx-shop-filters-head-actions">
                  <button type="button" className="svx-shop-clear-top" onClick={()=>clearFilters(true)}>Clear all</button>
                  <button type="button" className="svx-shop-close-mobile" onClick={() => setFiltersOpen(false)} aria-label="Close filters"><X size={18}/></button>
                </div>
              </div>

              <section className="svx-shop-filter-section svx-shop-facet-section">
                <h3>Category</h3>
                <label className="svx-shop-facet-option">
                  <input type="checkbox" checked={!category && !subcategory && !selectedCategories.length && !selectedSubcategories.length} onChange={chooseAllProducts}/>
                  <span>All products</span>
                  <b>{facets?.total?.toLocaleString() ?? "—"}</b>
                </label>
                {shopCategories.map((item) => {
                  const checked = multiCategorySet.has(item.value) || category === item.value;
                  const hasSelectedChild = item.subcategories.some((child) => multiSubcategorySet.has(`${item.value}::${child}`));
                  const open = expandedCategory === item.value || hasSelectedChild;
                  return (
                    <div key={item.value} className="svx-shop-facet-category-group">
                      <div className="svx-shop-facet-category-line">
                        <label className="svx-shop-facet-option">
                          <input type="checkbox" checked={checked} onChange={() => toggleShopCategory(item.value)}/>
                          <span>{item.label}</span>
                          <b>{categoryCount(item.value)?.toLocaleString() ?? "—"}</b>
                        </label>
                        <button type="button" className="svx-shop-facet-expand" aria-label={`${open ? "Collapse" : "Expand"} ${item.label} subcategories`} aria-expanded={open} onClick={() => setExpandedCategory((current) => current === item.value ? "" : item.value)}>
                          <ChevronDown size={14}/>
                        </button>
                      </div>
                      {open ? (
                        <div className="svx-shop-facet-subcategories" aria-label={`${item.label} subcategories`}>
                          {item.subcategories.map((child) => {
                            const key = `${item.value}::${child}`;
                            return (
                              <label key={key} className="svx-shop-facet-option svx-shop-facet-subcategory-option">
                                <input type="checkbox" checked={multiSubcategorySet.has(key) || (category === item.value && subcategory === child)} onChange={() => toggleShopSubcategory(item.value, child)}/>
                                <span>{child}</span>
                              </label>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>

              <section className="svx-shop-filter-section svx-shop-facet-section">
                <h3>Store</h3>
                <label className="svx-shop-facet-option"><input type="radio" name="ms-store" checked={!shopStore} onChange={()=>{setShopStore("");setPage(1);}}/><span>All stores</span></label>
                {storeFacets.map(item=><label className="svx-shop-facet-option" key={item.value}><input type="radio" name="ms-store" checked={shopStore===item.value} onChange={()=>{setShopStore(item.value);setPage(1);}}/><span>{item.label}</span><b>{item.count}</b></label>)}
              </section>
              <section className="svx-shop-filter-section svx-shop-facet-section">
                <h3>Availability</h3>
                {[
                  ["in_stock", "In stock"],
                  ["low_stock", "Low stock"],
                  ["out_of_stock", "Out of stock"],
                ].map(([value, label]) => (
                  <label className="svx-shop-facet-option" key={value}>
                    <input type="checkbox" checked={chosenStock.includes(value)} onChange={() => toggleFacet(value, chosenStock, setAvailability)}/>
                    <span>{label}</span>
                    <b>{stockCount(value)?.toLocaleString() ?? "—"}</b>
                  </label>
                ))}
              </section>

              <section className="svx-shop-filter-section svx-shop-price-section">
                <div className="svx-shop-filter-title">
                  <h3>Price</h3>
                  <span>{priceSummary}</span>
                </div>

                {priceFacet ? (
                  <div className="svx-shop-range" aria-label="Price range slider">
                    <input type="range" min={priceMin} max={priceMax} step="1" value={sliderMin}
                      aria-label="Minimum price slider" onChange={(event) => {
                        setPage(1);
                        setMinimumPrice(event.target.value === String(priceMin) ? "" : event.target.value);
                        if (Number(event.target.value) > sliderMax) setMaximumPrice(event.target.value);
                      }}/>
                    <input type="range" min={priceMin} max={priceMax} step="1" value={sliderMax}
                      aria-label="Maximum price slider" onChange={(event) => {
                        setPage(1);
                        setMaximumPrice(event.target.value === String(priceMax) ? "" : event.target.value);
                        if (Number(event.target.value) < sliderMin) setMinimumPrice(event.target.value);
                      }}/>
                  </div>
                ) : <p className="svx-shop-facet-note">Price sliders are available when products use one currency.</p>}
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

                  <span
                    className="svx-shop-price-divider"
                    aria-hidden="true"
                  >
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

                {priceFacet?.currency === "RWF" ? <div
                  className="svx-shop-price-presets"
                  aria-label="Common price ranges"
                >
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

              <section className="svx-shop-filter-section svx-shop-facet-section">
                <h3>Brand</h3>
                <div className="svx-shop-brand-search"><Search size={15} aria-hidden="true"/>
                  <input type="search" value={brandSearch} onChange={(event) => setBrandSearch(event.target.value)} placeholder="Search brands" aria-label="Search brands"/>
                </div>
                <div className="svx-shop-brand-list">
                  {brandFacets.filter((item) => item.label.toLowerCase().includes(brandSearch.trim().toLowerCase())).map((item) => (
                    <label className="svx-shop-facet-option" key={item.value}>
                      <input type="checkbox" checked={chosenBrands.includes(item.value)} onChange={() => toggleFacet(item.value, chosenBrands, setBrands)}/>
                      <span>{item.label}</span>
                      <b>{item.count.toLocaleString()}</b>
                    </label>
                  ))}
                  {brandFacets.length === 0 ? <p className="svx-shop-facet-note">No brands available</p> : null}
                </div>
              </section>

              <section className="svx-shop-filter-section">
                <h3>Receive your order</h3>

                <label className="svx-shop-choice">
                  <input
                    type="radio"
                    name="shop-delivery"
                    checked={!fulfilment}
                    onChange={() => {
                      setPage(1);
                      setFulfilment("");
                    }}
                  />
                  <span>
                    Pickup or delivery
                  </span>
                </label>

                <label className="svx-shop-choice">
                  <input
                    type="radio"
                    name="shop-delivery"
                    checked={
                      fulfilment === "pickup"
                    }
                    onChange={() => {
                      setPage(1);
                      setFulfilment("pickup");
                    }}
                  />
                  <span>Pickup</span>
                </label>

                <label className="svx-shop-choice">
                  <input
                    type="radio"
                    name="shop-delivery"
                    checked={
                      fulfilment ===
                      "delivery"
                    }
                    onChange={() => {
                      setPage(1);
                      setFulfilment(
                        "delivery",
                      );
                    }}
                  />
                  <span>Delivery</span>
                </label>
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

              {activeFilterCount > 0 ? (
                <button
                  type="button"
                  className="svx-shop-clear"
                  onClick={()=>clearFilters(true)}
                >
                  Clear filters
                </button>
              ) : null}

              <button
                type="button"
                className="svx-shop-view-results"
                onClick={() =>
                  setFiltersOpen(false)
                }
              >
                <span>Show products</span>

                <b>
                  {loading
                    ? "..."
                    : pagination.total.toLocaleString()}
                </b>
              </button>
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
                <div
                  className={cx(
                    "svx-commerce-state",
                    search &&
                      "svx-shop-search-empty",
                  )}
                >
                  <PackageSearch size={34} />

                  <span className="svx-shop-search-empty-label">
                    {search
                      ? "Search completed"
                      : "No matching products"}
                  </span>

                  <h2>
                    {search
                      ? (facets?.total > 0 ? "No products match these filters" : `We could not find “${search}”`)
                      : "No products found"}
                  </h2>

                  <p>
                    {search
                      ? (facets?.total > 0 ? "Try removing filters to see more matching products." : "Check the spelling, use fewer words, or browse every available product.")
                      : "Try another category, price range or search term."}
                  </p>

                  {search ? (
                    <div className="svx-shop-search-empty-query">
                      <Search
                        size={16}
                        aria-hidden="true"
                      />

                      <span>{search}</span>
                    </div>
                  ) : null}

                  {search && activeFilterCount > 0 ? <button type="button" onClick={()=>clearFilters(true)}>Clear filters and keep search</button> : null}
                  {search && search.trim().split(/\s+/).length>1 ? <button type="button" onClick={()=>{const term=search.trim().split(/\s+/).slice(0,-1).join(" ");setSearch(term);setSearchInput(term);setPage(1);}}>Try fewer words</button> : null}
                  <button type="button" onClick={()=>clearFilters()}>{search?"Browse all products":"Clear filters"}</button>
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
                        Page {pagination.page} of{" "}
                        {pagination.pages}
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
                                key={pageNumber}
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

      <MarketplaceFooter showCta={false} />
    </div>
  );
}
