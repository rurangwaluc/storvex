import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChevronLeft, ChevronRight, Search, Tag } from "lucide-react";
import { listMarketplaceProducts } from "../../services/marketplaceApi";
import { marketplaceQueryKeys } from "../../lib/marketplaceQueryKeys";
import { MarketplaceFooter, MarketplaceHeader, ProductCard } from "./MarketplaceHome";
import "../public/LandingPage.css";
import "./MarketplacePublic.css";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceDeals.css";

const PAGE_SIZE = 12;
const SORTS = [
  { value: "newest", label: "Newest deals" },
  { value: "price_asc", label: "Price: low to high" },
  { value: "price_desc", label: "Price: high to low" },
  { value: "name", label: "Product name" },
];

function pageFrom(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, 100000) : 1;
}

function saleIsValid(product) {
  const regular = Number(product?.regularPrice);
  const current = Number(product?.price);
  return product?.onSale === true && Number.isFinite(regular) &&
    Number.isFinite(current) && regular > 0 && current >= 0 && current < regular;
}

export default function MarketplaceDeals() {
  const [params, setParams] = useSearchParams();
  const sortParam = params.get("sort") || "newest";
  const sort = SORTS.some((option) => option.value === sortParam) ? sortParam : "newest";
  const page = pageFrom(params.get("page"));
  const search = (params.get("search") || "").trim().slice(0, 120);
  const [searchInput, setSearchInput] = useState(search);

  useEffect(() => { setSearchInput(search); }, [search]);

  const queryParams = useMemo(() => ({ onSale: true, sort, page, limit: PAGE_SIZE,
    ...(search ? { search } : {}),
  }), [sort, page, search]);

  const productsQuery = useQuery({
    queryKey: marketplaceQueryKeys.products(queryParams),
    queryFn: () => listMarketplaceProducts(queryParams),
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const response = productsQuery.data;
  const products = Array.isArray(response?.products) ? response.products.filter(saleIsValid) : [];
  const pagination = response?.pagination || {};
  const currentPage = pageFrom(pagination.page ?? page);
  const totalPages = Math.max(1, pageFrom(pagination.pages));
  const total = Number.isFinite(Number(pagination.total)) ? Math.max(0, Number(pagination.total)) : 0;

  const updateParams = (values) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([key, value]) => {
      if (value === "" || value === null || value === undefined || (key === "page" && value === 1) || (key === "sort" && value === "newest")) next.delete(key);
      else next.set(key, String(value));
    });
    setParams(next);
  };

  const submitSearch = (event) => {
    event.preventDefault();
    updateParams({ search: searchInput.trim().slice(0, 120), page: 1 });
  };

  const pagesToShow = [...new Set([1, currentPage - 1, currentPage, currentPage + 1, totalPages])]
    .filter((value) => value >= 1 && value <= totalPages)
    .sort((a, b) => a - b);

  return (
    <div className="storvex-marketplace svx-deals">
      <MarketplaceHeader />
      <main id="main-content" className="svx-deals__main">
        <div className="svx-deals__container">
          <nav className="svx-deals__breadcrumb" aria-label="Breadcrumb">
            <Link to="/marketplace">Marketplace</Link><span aria-hidden="true">/</span><span>Deals</span>
          </nav>
          <header className="svx-deals__intro">
  <div className="svx-deals__hero-primary">
    <span className="svx-deals__hero-label">
      MARKETPLACE DEALS
    </span>
    <h1>Deals worth discovering</h1>
    <p>
      Discover products currently offered at lower prices
      by stores on STORVEX.
    </p>
  </div>

  <div className="svx-deals__hero-stat">
    <span className="svx-deals__hero-label">
      CURRENT OFFERS
    </span>
    <strong>Explore deals</strong>
    <p>Browse active promotional prices.</p>
  </div>

  <div className="svx-deals__hero-info">
    <span className="svx-deals__hero-label">
      PRICE TRANSPARENCY
    </span>
    <strong>See what you save</strong>
    <p>
      Compare original and discounted prices
      before choosing a product.
    </p>
  </div>
</header>
          <div className="svx-deals__tools">
            <form className="svx-deals__search" onSubmit={submitSearch} role="search">
              <Search size={19} aria-hidden="true" />
              <input aria-label="Search deals" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} placeholder="Search discounted products" maxLength={120} />
              <button type="submit">Search</button>
            </form>
            <label className="svx-deals__sort">Sort by
              <select value={sort} onChange={(event) => updateParams({ sort: event.target.value, page: 1 })}>
                {SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          </div>
          <section className="svx-deals__results" aria-label="Discounted products">
            <div className="svx-deals__result-heading">
              <div><h2>Current offers</h2><p>{productsQuery.isSuccess ? `${total.toLocaleString()} discounted ${total === 1 ? "product" : "products"}` : "Browse available offers"}</p></div>
            </div>
            {productsQuery.isPending ? (
              <div className="svx-deals__state" role="status">Loading current deals…</div>
            ) : productsQuery.isError ? (
              <div className="svx-deals__state" role="alert"><h3>Unable to load deals</h3><p>Offers could not be loaded. Please try again.</p><button onClick={() => productsQuery.refetch()} type="button">Try again</button></div>
            ) : products.length === 0 ? (
              <div className="svx-deals__state"><h3>No active deals found</h3><p>Try a different search or browse the full marketplace catalogue.</p><Link to="/marketplace/shop">Browse Shop</Link></div>
            ) : (
              <div className="svx-deals__grid svx-commerce-product-grid">
                {products.map((product) => <ProductCard key={`${product.seller?.slug || "store"}:${product.slug || product.id}`} product={product} />)}
              </div>
            )}
            {productsQuery.isSuccess && totalPages > 1 ? (
              <nav className="svx-deals__pagination" aria-label="Deals pages">
                <button type="button" disabled={currentPage <= 1} onClick={() => updateParams({ page: currentPage - 1 })} aria-label="Previous page"><ChevronLeft size={18} /></button>
                {pagesToShow.map((number, index) => <span key={number} className="svx-deals__page-item">
                  {index > 0 && number > pagesToShow[index - 1] + 1 ? <span aria-hidden="true">…</span> : null}
                  <button type="button" aria-current={number === currentPage ? "page" : undefined} onClick={() => updateParams({ page: number })}>{number}</button>
                </span>)}
                <button type="button" disabled={currentPage >= totalPages} onClick={() => updateParams({ page: currentPage + 1 })} aria-label="Next page"><ChevronRight size={18} /></button>
              </nav>
            ) : null}
          </section>
          <Link className="svx-deals__shop-link" to="/marketplace/shop"><ArrowLeft size={16} /> Explore all products</Link>
        </div>
      </main>
      <MarketplaceFooter showCta={false} />
    </div>
  );
}
