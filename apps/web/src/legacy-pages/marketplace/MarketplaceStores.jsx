import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight, Check, ChevronLeft, ChevronRight, MapPin,
  Package, RefreshCw, Search, SlidersHorizontal, Store,
  Truck, X,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { listMarketplaceStores } from "../../services/marketplaceApi";
import { marketplaceQueryKeys } from "../../lib/marketplaceQueryKeys";
import { MarketplaceFooter, MarketplaceHeader } from "./MarketplaceHome";

import "../public/LandingPage.css";
import "./MarketplacePublic.css";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceStoresPremium.css";

// Responsive API page sizes: 3x3 desktop, 2x4 tablet, 1x6 mobile.
const STORES_PAGE_SIZES = { desktop: 9, tablet: 8, mobile: 6 };
function storesPageSize(width) {
  if (width <= 620) return STORES_PAGE_SIZES.mobile;
  if (width < 1200) return STORES_PAGE_SIZES.tablet;
  return STORES_PAGE_SIZES.desktop;
}
const SORT_OPTIONS = [
  { value: "name", label: "Store name" },
  { value: "newest", label: "Newest" },
  { value: "products", label: "Most products" },
];
const FULFILMENT_OPTIONS = [
  { value: "", label: "All services" },
  { value: "pickup", label: "Pickup available" },
  { value: "delivery", label: "Delivery available" },
];
const clean = (value) => String(value || "").trim();
const validSort = (value) => SORT_OPTIONS.some((item) => item.value === value) ? value : "name";
const validFulfilment = (value) => FULFILMENT_OPTIONS.some((item) => item.value === value) ? value : "";
const positivePage = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 1;
};

function DirectoryCard({ store }) {
  const location = [store.location?.locality, store.location?.area, store.market?.countryName]
    .filter(Boolean).join(", ");
  const availableCount = Number(store.availableProductCount || 0);
  const isOpen = !store.temporarilyClosed;
  const destination = `/marketplace/stores/${encodeURIComponent(store.slug)}`;

  return (
    <article className="svx-stores-card">
      <div className="svx-stores-card-top">
        <div className="svx-stores-card-identity">
          <div className="svx-stores-card-logo">
            {store.logoUrl ? (
              <img src={store.logoUrl} alt="" loading="lazy" />
            ) : <Store size={25} aria-hidden="true" />}
          </div>
          <div className="svx-stores-card-identity-text">
            <h3>{store.name}</h3>
            {location ? <p className="svx-stores-card-location"><MapPin size={15} aria-hidden="true" /> {location}</p> : null}
          </div>
        </div>
        <span className={isOpen ? "svx-stores-status" : "svx-stores-status is-paused"}>
          <i aria-hidden="true" />
          {isOpen ? "Open for requests" : "Temporarily closed"}
        </span>
      </div>
      <div className="svx-stores-card-body">
        {store.description ? <p className="svx-stores-card-description">{store.description}</p> : null}
      </div>
      <div className="svx-stores-card-details">
        <span><Package size={15} aria-hidden="true" /> {availableCount.toLocaleString()} {availableCount === 1 ? "product" : "products"}</span>
        {store.pickupEnabled ? <span><Check size={15} aria-hidden="true" /> Pickup</span> : null}
        {store.deliveryEnabled ? <span><Truck size={15} aria-hidden="true" /> Delivery</span> : null}
      </div>
      <Link className="svx-stores-card-action" to={destination} aria-label={`Visit ${store.name}`}>
        Explore store <ArrowRight size={17} aria-hidden="true" />
      </Link>
    </article>
  );
}

function StoresSkeleton() {
  return (
    <div className="svx-stores-grid" aria-label="Loading stores" aria-busy="true">
      {Array.from({ length: 4 }, (_, index) => (
        <div className="svx-stores-card svx-stores-skeleton" key={index} aria-hidden="true">
          <span /><span /><span /><span />
        </div>
      ))}
    </div>
  );
}

export default function MarketplaceStores() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState(clean(searchParams.get("search")));
  const [search, setSearch] = useState(clean(searchParams.get("search")));
  const [area, setArea] = useState(clean(searchParams.get("area") || searchParams.get("district")));
  const [fulfilment, setFulfilment] = useState(validFulfilment(searchParams.get("fulfilment")));
  const [openOnly, setOpenOnly] = useState(searchParams.get("openOnly") === "true");
  const [sort, setSort] = useState(validSort(searchParams.get("sort")));
  const [page, setPage] = useState(positivePage(searchParams.get("page")));
  const [pageSize, setPageSize] = useState(() =>
    typeof window === "undefined" ? STORES_PAGE_SIZES.desktop : storesPageSize(window.innerWidth)
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [locationsExpanded, setLocationsExpanded] = useState(true);

  // Match viewport changes without losing the user's approximate result position.
  // Queries include limit so React Query never reuses results from another page size.
  useEffect(() => {
    let previousSize = storesPageSize(window.innerWidth);
    const updateViewport = () => {
      const nextSize = storesPageSize(window.innerWidth);
      if (nextSize === previousSize) return;
      setPage((current) => Math.floor(((current - 1) * previousSize) / nextSize) + 1);
      previousSize = nextSize;
      setPageSize(nextSize);
    };
    window.addEventListener("resize", updateViewport, { passive: true });
    updateViewport();
    return () => window.removeEventListener("resize", updateViewport);
  }, []);

  const query = useMemo(() => ({
    search, area, fulfilment, openOnly: openOnly || "", sort, page, limit: pageSize,
  }), [search, area, fulfilment, openOnly, sort, page, pageSize]);

  const storesQuery = useQuery({
    queryKey: marketplaceQueryKeys.stores(query),
    queryFn: () => listMarketplaceStores(query),
    staleTime: 60_000,
    gcTime: 600_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  const data = storesQuery.data;
  const stores = Array.isArray(data?.stores) ? data.stores : [];
  const areas = Array.isArray(data?.areas) ? data.areas : Array.isArray(data?.districts) ? data.districts : [];
  const paging = data?.pagination || {};
  const total = Number(paging.total || 0);
  const pages = Math.max(1, Number(paging.pages || 1));
  const currentPage = Math.max(1, Number(paging.page || page));
  const hasPrevious = Boolean(paging.hasPreviousPage);
  const hasNext = Boolean(paging.hasNextPage);
  const countLabel = `${total.toLocaleString()} ${total === 1 ? "store" : "stores"}`;
  const activeFilters = [search, area, fulfilment, openOnly ? "open" : ""].filter(Boolean).length;

  useEffect(() => {
    const next = new URLSearchParams();
    if (search) next.set("search", search);
    if (area) next.set("area", area);
    if (fulfilment) next.set("fulfilment", fulfilment);
    if (openOnly) next.set("openOnly", "true");
    if (sort !== "name") next.set("sort", sort);
    if (page > 1) next.set("page", String(page));
    setSearchParams(next, { replace: true });
  }, [search, area, fulfilment, openOnly, sort, page, setSearchParams]);

  useEffect(() => {
    if (!filtersOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event) => {
      if (event.key === "Escape") setFiltersOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filtersOpen]);

  function updateArea(next) { setArea(next); setPage(1); }
  function updateFulfilment(next) { setFulfilment(next); setPage(1); }
  function updateOpenOnly(next) { setOpenOnly(next); setPage(1); }
  function clearAll() {
    setSearchInput(""); setSearch(""); setArea(""); setFulfilment(""); setOpenOnly(false); setPage(1);
  }
  function goToPage(next) {
    if (next < 1 || next > pages || next === currentPage) return;
    setPage(next);
    document.getElementById("store-results")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }
  const pageNumbers = Array.from(new Set([1, pages, currentPage - 1, currentPage, currentPage + 1]))
    .filter((number) => number > 0 && number <= pages).sort((a, b) => a - b);

  return (
    <div className="storvex-landing storvex-marketplace svx-stores-page">
      <MarketplaceHeader />
      <main>
        <section className="svx-stores-intro" aria-labelledby="stores-title">
          <div className="svx-stores-intro-inner">
            <div className="svx-stores-intro-copy">
              <span className="svx-stores-eyebrow">STORVEX MARKETPLACE  /  LOCAL STORES</span>
              <h1 id="stores-title">Find a store that fits your needs</h1>
              <p>Explore local sellers, browse their products and choose pickup or delivery where available.</p>
            </div>
            <form className="svx-stores-search" role="search" onSubmit={(event) => {
              event.preventDefault(); setSearch(clean(searchInput)); setPage(1);
            }}>
              <Search size={20} aria-hidden="true" />
              <input type="search" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search stores by name" aria-label="Search stores" />
              <button type="submit">Search <ArrowRight size={17} aria-hidden="true" /></button>
            </form>
          </div>
        </section>

        <section className="svx-stores-directory" id="store-results" aria-labelledby="directory-heading">
          <div className="svx-stores-toolbar">
            <div className="svx-stores-results-heading">
              <span className="svx-stores-eyebrow">DISCOVER STORES</span>
              <h2 id="directory-heading">Stores to explore</h2>
              <p aria-live="polite">{storesQuery.isPending ? "Finding stores…" : countLabel}</p>
            </div>
            <div className="svx-stores-tools">
              <button type="button" className="svx-stores-open-filters" onClick={() => setFiltersOpen(true)} aria-haspopup="dialog">
                <SlidersHorizontal size={17} aria-hidden="true" /> Filters {activeFilters > 0 ? <b>{activeFilters}</b> : null}
              </button>
              <label className="svx-stores-sort">
                <span>Sort by</span>
                <select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}>
                  {SORT_OPTIONS.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
                </select>
              </label>
            </div>
          </div>

          {activeFilters > 0 ? (
            <div className="svx-stores-applied" aria-label="Active store filters">
              {search ? <button type="button" onClick={() => {setSearch("");setSearchInput("");setPage(1);}}>Search: {search} <X size={13}/></button> : null}
              {area ? <button type="button" onClick={() => updateArea("")}>Area: {area} <X size={13}/></button> : null}
              {fulfilment ? <button type="button" onClick={() => updateFulfilment("")}>{fulfilment === "pickup" ? "Pickup" : "Delivery"} <X size={13}/></button> : null}
              {openOnly ? <button type="button" onClick={() => updateOpenOnly(false)}>Open for requests <X size={13}/></button> : null}
              <button type="button" className="svx-stores-applied-clear" onClick={clearAll}>Clear all</button>
            </div>
          ) : null}

          <div className={filtersOpen ? "svx-stores-layout filters-open" : "svx-stores-layout"}>
            {filtersOpen ? <button type="button" className="svx-stores-backdrop" aria-label="Close filters" onClick={() => setFiltersOpen(false)} /> : null}
            <aside className="svx-stores-filters" aria-label="Filter stores">
              <div className="svx-stores-filter-head">
                <strong>Filters</strong>
                <button type="button" className="svx-stores-filter-close" onClick={() => setFiltersOpen(false)} aria-label="Close filters"><X size={19}/></button>
                <button type="button" className="svx-stores-filter-clear" onClick={clearAll} disabled={!activeFilters}>Clear all</button>
              </div>
              <div className="svx-stores-filter-group">
                <button type="button" className="svx-stores-group-toggle" onClick={() => setLocationsExpanded((value) => !value)} aria-expanded={locationsExpanded}>
                  Location <span>{locationsExpanded ? "−" : "+"}</span>
                </button>
                {locationsExpanded ? <div className="svx-stores-options">
                  <label><input type="radio" name="store-area" checked={!area} onChange={() => updateArea("")} /><span>All areas</span></label>
                  {areas.map((item) => <label key={item}><input type="radio" name="store-area" checked={area === item} onChange={() => updateArea(item)}/><span>{item}</span></label>)}
                  {!areas.length && !storesQuery.isPending ? <p className="svx-stores-filter-note">No additional areas listed.</p> : null}
                </div> : null}
              </div>
              <div className="svx-stores-filter-group">
                <h3>Receive your order</h3>
                <div className="svx-stores-options">
                  {FULFILMENT_OPTIONS.map((item) => <label key={item.value}><input type="radio" name="store-service" checked={fulfilment === item.value} onChange={() => updateFulfilment(item.value)}/><span>{item.label}</span></label>)}
                </div>
              </div>
              <div className="svx-stores-filter-group">
                <h3>Store availability</h3>
                <div className="svx-stores-options"><label><input type="checkbox" checked={openOnly} onChange={(event) => updateOpenOnly(event.target.checked)}/><span>Open for requests</span></label></div>
              </div>
              <button type="button" className="svx-stores-view-results" onClick={() => setFiltersOpen(false)}>View {countLabel}</button>
            </aside>

            <div className="svx-stores-results">
              {storesQuery.isPending ? <StoresSkeleton /> : storesQuery.isError ? (
                <div className="svx-stores-state" role="alert">
                  <Store size={32} aria-hidden="true" />
                  <h3>Stores couldn't be loaded</h3>
                  <p>{storesQuery.error?.message || "Please check your connection and try again."}</p>
                  <button type="button" onClick={() => storesQuery.refetch()}><RefreshCw size={16}/> Try again</button>
                </div>
              ) : stores.length ? (
                <>
                  <div className="svx-stores-grid">
                    {stores.map((store) => <DirectoryCard store={store} key={store.slug} />)}
                  </div>
                  {pages > 1 ? <nav className="svx-stores-pagination" aria-label="Store pages">
                    <button type="button" disabled={!hasPrevious} onClick={() => goToPage(currentPage - 1)}><ChevronLeft size={16}/> Previous</button>
                    <div>
                      {pageNumbers.map((number, index) => <span key={number}>
                        {index > 0 && number - pageNumbers[index - 1] > 1 ? <span className="svx-stores-page-ellipsis">…</span> : null}
                        <button type="button" className={number === currentPage ? "is-current" : ""} aria-current={number === currentPage ? "page" : undefined} onClick={() => goToPage(number)}>{number}</button>
                      </span>)}
                    </div>
                    <button type="button" disabled={!hasNext} onClick={() => goToPage(currentPage + 1)}>Next <ChevronRight size={16}/></button>
                  </nav> : null}
                </>
              ) : (
                <div className="svx-stores-state">
                  <Store size={32} aria-hidden="true" />
                  <h3>No stores found</h3>
                  <p>Try another name, location or service to discover more stores.</p>
                  {activeFilters > 0 ? <button type="button" onClick={clearAll}>Clear search and filters</button> : null}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>
      <MarketplaceFooter showCta={false} />
    </div>
  );
}
