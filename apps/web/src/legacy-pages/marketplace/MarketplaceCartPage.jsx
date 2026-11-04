import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import MarketplaceHeader from "./MarketplaceHeader";
import { CartPanel } from "./MarketplaceCustomerPanel";
import { useMarketplaceCustomerStore } from "./marketplaceCustomerStore";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceCartPage.css";

export default function MarketplaceCartPage() {
  const navigate = useNavigate();
  const store = useMarketplaceCustomerStore();
  const onClose = () => navigate("/marketplace/shop");
  return (
    <div className="svx-cart-route">
      <MarketplaceHeader />
      <CartPanel store={store} onClose={onClose} notify={(message) => toast.success(message)} />
    </div>
  );
}
