import { Heart, ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import MarketplaceHeader from "./MarketplaceHeader";
import { MarketplaceFooter } from "./MarketplaceHome";
import MarketplaceCustomerSavedProducts from "./MarketplaceCustomerSavedProducts";
import "./MarketplaceCustomerAuth.css";
import "./MarketplaceCollectionPages.css";

export default function MarketplaceSavedPage() {
  return (
    <div className="svx-collection-route">
      <MarketplaceHeader />
      <main className="svx-collection-main">
        <nav className="svx-collection-breadcrumb" aria-label="Breadcrumb">
          <Link to="/marketplace/shop">Shop</Link><span aria-hidden="true">/</span><span>Saved products</span>
        </nav>
        <div className="svx-collection-heading">
          <div className="svx-collection-heading-copy">
            <span className="svx-collection-heading-icon"><Heart size={25} aria-hidden="true" /></span>
            <div><h1>Saved Products</h1><p>Keep your favorite products together and come back to them anytime.</p></div>
          </div>
          <Link className="svx-collection-secondary-link" to="/marketplace/shop">Continue shopping <ArrowRight size={17}/></Link>
        </div>
        <div className="svx-collection-content svx-collection-saved">
          <MarketplaceCustomerSavedProducts />
        </div>
      </main>
      <MarketplaceFooter showCta={false} />
    </div>
  );
}
