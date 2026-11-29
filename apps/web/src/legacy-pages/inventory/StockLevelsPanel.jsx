import "./StockLevelsPremium.css";
// STORVEX_S03D_FINAL — read-only stock levels using the existing inventory endpoint.
import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { getActiveBranchId } from "../../services/apiClient";
import inventoryApi from "../../services/inventoryApi";
export default function StockLevelsPanel() {
  const [branch,setBranch]=useState(()=>getActiveBranchId() || "default");
  const [q,setQ]=useState("");
  const [search,setSearch]=useState("");
  useEffect(()=>{const t=setTimeout(()=>setSearch(q.trim()),250);return()=>clearTimeout(t);},[q]);
  const query=useInfiniteQuery({
    queryKey:["stock-levels-panel",branch,search],initialPageParam:undefined,
    queryFn:({pageParam})=>inventoryApi.getProducts({q:search,limit:20,...(pageParam?{cursor:pageParam}:{})},{branchId:branch==="default"?undefined:branch}),
    getNextPageParam:last=>last?.nextCursor || undefined,staleTime:0,gcTime:0,retry:false,
  });
  useEffect(()=>{const refresh=()=>{setBranch(getActiveBranchId() || "default");query.refetch();};window.addEventListener("storvex:branch-changed",refresh);window.addEventListener("storvex:workspace-refreshed",refresh);return()=>{window.removeEventListener("storvex:branch-changed",refresh);window.removeEventListener("storvex:workspace-refreshed",refresh);};},[query.refetch]);
  const rows=[...new Map((query.data?.pages || []).flatMap(p=>p.products || []).map(p=>[p.id,p])).values()];

  // STORVEX_PREMIUM_STOCK_LEVELS

  const formatQty = value =>
    value == null || !Number.isFinite(Number(value))
      ? "—"
      : Number(value).toLocaleString("en-US");

  function stockStatus(product) {
    const raw = product.effectiveStockQty;

    if (raw == null || !Number.isFinite(Number(raw))) {
      return { label: "Unavailable", tone: "neutral" };
    }

    const quantity = Number(raw);

    if (quantity <= 0) {
      return { label: "Out of stock", tone: "danger" };
    }

    const minimum = product.minStockLevel;

    if (
      minimum != null &&
      Number.isFinite(Number(minimum)) &&
      quantity <= Number(minimum)
    ) {
      return { label: "Low stock", tone: "warning" };
    }

    return { label: "In stock", tone: "success" };
  }

  function productImage(product) {
    return [
      product.imageUrl,
      product.thumbnailUrl,
      product.image?.url,
      product.images?.[0]?.url,
      typeof product.images?.[0] === "string"
        ? product.images[0]
        : null,
    ].find(value =>
      typeof value === "string" && value.trim()
    );
  }

  const loading = query.isPending || q.trim() !== search;

  return (
    <section className="svx-levels-panel svx-levels-premium">
      <header className="svx-lp-header">
        <div>
          <h2>Stock levels</h2>
          <p>Monitor available stock across your products.</p>
        </div>
        {!loading && !query.isError && (
          <span className="svx-lp-count">
            {formatQty(rows.length)} products
          </span>
        )}
      </header>

      <div className="svx-lp-toolbar">
        <label className="svx-levels-search svx-lp-search">
          <Search size={18} aria-hidden="true" />
          <input
            aria-label="Search stock levels"
            placeholder="Search products"
            value={q}
            onChange={event => setQ(event.target.value)}
          />
          {q && (
            <button
              type="button"
              className="svx-lp-clear"
              aria-label="Clear search"
              onClick={() => setQ("")}
            >
              ×
            </button>
          )}
        </label>
      </div>

      <div className="svx-lp-table-wrap">
        <table className="svx-lp-table">
          <colgroup>
            <col className="svx-lp-product-col" />
            <col className="svx-lp-quantity-col" />
            <col className="svx-lp-status-col" />
          </colgroup>

          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col">In stock</th>
              <th scope="col">Status</th>
            </tr>
          </thead>

          <tbody aria-busy={loading}>
            {loading ? (
              Array.from({ length: 5 }, (_, index) => (
                <tr key={index} aria-hidden="true">
                  <td>
                    <div className="svx-lp-product">
                      <span className="svx-lp-skeleton svx-lp-skeleton-photo" />
                      <div className="svx-lp-copy">
                        <span className="svx-lp-skeleton svx-lp-skeleton-name" />
                        <span className="svx-lp-skeleton svx-lp-skeleton-meta" />
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="svx-lp-skeleton svx-lp-skeleton-qty" />
                  </td>
                  <td>
                    <span className="svx-lp-skeleton svx-lp-skeleton-status" />
                  </td>
                </tr>
              ))
            ) : query.isError ? (
              <tr>
                <td colSpan={3}>
                  <div className="svx-lp-empty" role="alert">
                    <strong>Unable to load stock levels</strong>
                    <p>Please try again.</p>
                    <button
                      type="button"
                      onClick={() => query.refetch()}
                    >
                      Try again
                    </button>
                  </div>
                </td>
              </tr>
            ) : !rows.length ? (
              <tr>
                <td colSpan={3}>
                  <div className="svx-lp-empty">
                    <Search size={24} aria-hidden="true" />
                    <strong>No matching products</strong>
                    <p>Try a different product search.</p>
                  </div>
                </td>
              </tr>
            ) : (
              rows.map(product => {
                const image = productImage(product);
                const status = stockStatus(product);
                const metadata = [
                  product.brand,
                  product.category,
                ].filter(Boolean).join(" / ");

                return (
                  <tr key={product.id}>
                    <td>
                      <div className="svx-lp-product">
                        <span className="svx-lp-photo">
                          <svg
                            viewBox="0 0 24 24"
                            width="22"
                            height="22"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M12 3 21 8v8l-9 5-9-5V8z" />
                            <path d="m3 8 9 5 9-5M12 13v8M7.5 5.5l9 5" />
                          </svg>
                          {image && (
                            <img
                              key={image}
                              src={image}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              onError={event => {
                                event.currentTarget.style.display = "none";
                              }}
                            />
                          )}
                        </span>

                        <span className="svx-lp-copy">
                          <strong>{product.name}</strong>
                          {metadata && <small>{metadata}</small>}
                        </span>
                      </div>
                    </td>

                    <td className="svx-lp-quantity">
                      {formatQty(product.effectiveStockQty)}
                    </td>

                    <td>
                      <span className={`svx-lp-status is-${status.tone}`}>
                        <span aria-hidden="true" />
                        {status.label}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {!loading && !query.isError && rows.length > 0 && (
        <footer className="svx-lp-footer">
          <span>
            Showing {formatQty(rows.length)} products
          </span>
          {query.hasNextPage && (
            <button
              type="button"
              disabled={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
            >
              {query.isFetchingNextPage
                ? "Loading…"
                : "Load more products"}
            </button>
          )}
        </footer>
      )}
    </section>
  );
}
