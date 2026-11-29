import { ArrowRight, GitCompareArrows } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import MarketplaceHeader from "./MarketplaceHeader";
import { MarketplaceFooter } from "./MarketplaceHome";
import { ComparePanel } from "./MarketplaceCustomerPanel";
import { useMarketplaceCustomerStore } from "./marketplaceCustomerStore";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceCollectionPages.css";

export default function MarketplaceComparePage() {
  const store = useMarketplaceCustomerStore();
  const navigate = useNavigate();
  return (
    <div className="svx-collection-route">
      <MarketplaceHeader />
      <main className="svx-collection-main">
        <nav className="svx-collection-breadcrumb" aria-label="Breadcrumb">
          <Link to="/marketplace/shop">Shop</Link><span aria-hidden="true">/</span><span>Compare products</span>
        </nav>
        <div className="svx-collection-heading">
          <div className="svx-collection-heading-copy">
            <span className="svx-collection-heading-icon"><GitCompareArrows size={25} aria-hidden="true" /></span>
            <div><h1>Compare Products</h1><p>Compare products from the same category before choosing.</p></div>
          </div>
          <Link className="svx-collection-secondary-link" to="/marketplace/shop">Browse products <ArrowRight size={17}/></Link>
        </div>
        <div className="svx-collection-content svx-collection-compare">
          <ComparePanel store={store} onClose={() => navigate("/marketplace/shop")} notify={(message, type) => type === "error" ? toast.error(message) : toast.success(message)} />
        </div>
      </main>
      <MarketplaceFooter showCta={false} />
    </div>
  );
}
