import { useLocation, useNavigate } from "react-router-dom";
import { useMarketplaceCustomerSession } from "./MarketplaceCustomerSession";
import toast from "react-hot-toast";
import MarketplaceHeader from "./MarketplaceHeader";
import { CartPanel } from "./MarketplaceCustomerPanel";
import { useMarketplaceCustomerStore } from "./marketplaceCustomerStore";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceCartPage.css";

export default function MarketplaceCartPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const store = useMarketplaceCustomerStore();
  const onClose = () => navigate("/marketplace/shop");
  const reviewing = new URLSearchParams(location.search).get("review") === "1";
  const session = useMarketplaceCustomerSession({ verify: reviewing });
  return (
    <div className="svx-cart-route">
      <MarketplaceHeader />
      {reviewing && session.checking ? (
        <div className="svx-c02-shell c02-reference" role="status" aria-busy="true" aria-label="Preparing checkout">
          <div className="c02-card"><div className="c02-title"><h2>Checkout</h2></div><div className="c02-skeleton" /></div>
          <div className="c02-card"><div className="c02-title"><h2>Your order</h2></div><div className="c02-skeleton" /></div>
        </div>
      ) : (
        <CartPanel checkoutSession={session} initialReview={reviewing} onReviewBack={() => navigate("/marketplace/cart", {replace:true})} store={store} onClose={onClose} notify={(message) => toast.success(message)} />
      )}
      <footer className="c01-transaction-footer" aria-label="Purchase information">
        <nav aria-label="Legal and support">
          <a href="/terms">Terms of service</a>
          <a href="/privacy">Privacy policy</a>
          <a href="https://wa.me/250785587830" target="_blank" rel="noopener noreferrer">Help &amp; support</a>
        </nav>
        <p>© {new Date().getFullYear()} RURAXIS LTD. Storvex is a product of RURAXIS LTD.</p>
      </footer>
    </div>
  );
}
