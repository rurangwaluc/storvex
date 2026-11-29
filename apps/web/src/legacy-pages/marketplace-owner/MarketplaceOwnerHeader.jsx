import { NavLink } from "react-router-dom";
import { ExternalLink } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getMarketplaceProfile } from "../../services/storeApi";

function navClass({isActive}) {
  return "svx-market-owner-tab"+(isActive?" is-active":"");
}

export default function MarketplaceOwnerHeader({
  title,
  description="Manage your online store and customer orders."
}) {
  const profile=useQuery({
    queryKey:["marketplace","owner","workspace-store-profile"],
    queryFn:getMarketplaceProfile,
    staleTime:0,
    retry:false
  });

  const slug=profile.data?.profile?.publicSlug;
  const enabled=profile.data?.profile?.marketplaceEnabled===true;

  return (
    <header className="svx-market-owner-header">
      <div className="svx-mp02-header-main">
        <div>
          <h1>Marketplace</h1>
          <p>{description}</p>
        </div>

        {slug && enabled?(
          <a
            className="svx-mp02-view-store"
            href={`/marketplace/stores/${encodeURIComponent(slug)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink size={16}/>
            View store
          </a>
        ):(
          <button
            type="button"
            className="svx-mp02-view-store"
            disabled
            title="Public store unavailable"
          >
            <ExternalLink size={16}/>
            View store
          </button>
        )}
      </div>

      <nav className="svx-market-owner-tabs"
        aria-label="Marketplace sections">

        <NavLink to="/app/marketplace" end className={navClass}>
          Orders
        </NavLink>

        <NavLink to="/app/marketplace/products" className={navClass}>
          Products
        </NavLink>

        <NavLink to="/app/marketplace/feedback" className={navClass}>
          Reviews
        </NavLink>

        <NavLink to="/app/marketplace/analytics" className={navClass}>
          Performance
        </NavLink>

        <NavLink to="/app/marketplace/settings" className={navClass}>
          Store settings
        </NavLink>
      </nav>
    </header>
  );
}
