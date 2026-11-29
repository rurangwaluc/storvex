import { useEffect, useState } from "react";
import { useLocation, useNavigate, Link } from "react-router-dom";
import InventoryList from "./InventoryList";
import StockAdjustments from "./StockAdjustments";
import StockSectionNavigation from "./StockSectionNavigation";
import StockOverviewMetrics from "./StockOverviewMetrics";
import StockLevelsPanel from "./StockLevelsPanel";
import { WorkspaceRestockDrawer } from "./Reorder";
import "./ProductsWorkspace.css";

const STORAGE_KEY = "storvex-products-selected-tab";

function readInitialTab(path) {
  if (path.endsWith("/stock-history")) return "movements";
  if (path === "/app/inventory") return "products";
  try {
    return sessionStorage.getItem(STORAGE_KEY) === "movements"
      ? "movements" : "products";
  } catch {
    return "products";
  }
}

export default function ProductsWorkspace() {
  const location = useLocation();
  const navigate = useNavigate();

  const [tab, setTab] = useState(
    () => new URLSearchParams(location.search).get("restock") === "1" ? "movements" : readInitialTab(location.pathname)
  );
  const [restockOpen, setRestockOpen] = useState(false);
  const [stockRefresh, setStockRefresh] = useState(0);
  useEffect(() => {
    if (new URLSearchParams(location.search).get("restock") !== "1") return;
    setTab("movements");
    setRestockOpen(true);
    const params = new URLSearchParams(location.search);
    params.delete("restock");
    navigate({ pathname: "/app/products", search: params.toString() ? `?${params}` : "" }, { replace: true });
  }, [location.search, navigate]);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, tab);
    } catch {
      // Storage can be unavailable.
    }
  }, [tab]);

  useEffect(() => {
    if (location.pathname !== "/app/products") {
      navigate("/app/products", { replace: true });
    }
  }, [location.pathname, navigate]);

  return (
    <div className="svx-products-workspace">
      <header className="svx-products-workspace-header">
        <div>
          <h1>Products &amp; Stock</h1>
          <p>Manage products and inventory in one place</p>
        </div>
        {tab === "products" && (
          <Link to="/app/inventory/new" className="svx-products-workspace-add">
            <span aria-hidden="true">+</span>
            Add product
          </Link>
        )}
      </header>

      <nav className="svx-products-workspace-tabs"
        aria-label="Products workspace">
        <button type="button"
          className={tab === "products" ? "is-active" : ""}
          aria-current={tab === "products" ? "page" : undefined}
          onClick={() => setTab("products")}>
          Products
        </button>
        <button type="button"
          className={tab === "movements" ? "is-active" : ""}
          aria-current={tab === "movements" ? "page" : undefined}
          onClick={() => setTab("movements")}>
          Stock
        </button>
      </nav>

      <div hidden={tab !== "products"}>
        <InventoryList />
      </div>
      <div hidden={tab !== "movements"}>
        {/* STORVEX_STOCK_APPROVED_SECTION_01_20261123 — approved reference, first section. */}
        <section className="svx-stock-workspace-intro svx-stock-intro-approved" aria-labelledby="svx-stock-overview-heading">
          <div className="svx-stock-workspace-intro-copy">
            <h2 id="svx-stock-overview-heading">Stock overview</h2>
            <p>Monitor and manage inventory across your branch.</p>
          </div>
          <div className="svx-stock-workspace-actions">
            <button type="button" className="svx-stock-workspace-action-primary" onClick={() => setRestockOpen(true)}>
              <span aria-hidden="true" className="svx-stock-restock-plus">+</span>
              Restock
            </button>
          </div>
        </section>
        {/* STORVEX_STOCK_APPROVED_SECTION_03_20261123 — section switching, no new stock mutation routes. */}
        <StockOverviewMetrics key={stockRefresh} />
        <StockSectionNavigation onOpenProducts={() => setTab("products")} levels={<StockLevelsPanel key={stockRefresh} />}>
          <StockAdjustments key={stockRefresh} />
        </StockSectionNavigation>
      </div>
      <WorkspaceRestockDrawer requestedOpen={restockOpen} onRequestClose={() => setRestockOpen(false)} onSaved={() => {
        setStockRefresh(value => value + 1);
        window.dispatchEvent(new Event("storvex:workspace-refreshed"));
      }} />
    </div>
  );
}
