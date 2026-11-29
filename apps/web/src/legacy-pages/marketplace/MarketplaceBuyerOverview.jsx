import { useState } from "react";
import { useBuyerCompactViewport } from "./MarketplaceBuyerPagination";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowRight, Package, Heart, Headphones, ShoppingCart, UserRound } from "lucide-react";
import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import { loadMarketplaceCustomerOrders } from "../../services/marketplaceCustomerAuth";
import { formatMoney } from "./MarketplaceHome";
import { useMarketplaceCustomerStore, marketplaceProductAvailable } from "./marketplaceCustomerStore";

const activeStatuses = new Set(["REQUESTED", "CONFIRMED", "PREPARING", "READY_FOR_PICKUP", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"]);
const track = order => `/marketplace/account?order=${encodeURIComponent(order.id)}`;
const productPath = item => `/marketplace/${encodeURIComponent(item.seller.slug)}/${encodeURIComponent(item.slug)}`;
function dateLabel(order) {
  const date = new Date(order.placedAt);
  if (!Number.isFinite(date.getTime())) return "Date unavailable";
  try { return new Intl.DateTimeFormat(order.market?.locale || "en", { dateStyle: "medium", ...(order.market?.timezone ? {timeZone: order.market.timezone} : {}) }).format(date); }
  catch { return date.toLocaleDateString("en"); }
}
function Thumb({src}) {
  const [failed,setFailed] = useState(false);
  return <div className="ba01-thumb">{src && !failed ? <img src={src} alt="" loading="lazy" onError={()=>setFailed(true)}/> : <Package size={24}/>}</div>;
}
function OrderRow({order, completed, onSection}) {
  const item = order.items?.[0];
  return <article className="ba01-order"><Thumb key={item?.image} src={item?.image}/><div className="ba01-order-copy"><strong>{item?.name || "Marketplace order"}</strong><span>{order.storeName}</span><small>Order {order.orderNumber}</small>{order.items?.length > 1 && <small>+ {order.items.length-1} more products</small>}</div><div className="ba01-order-meta"><div><small>Placed</small><strong>{dateLabel(order)}</strong></div><div><small>Fulfilment</small><strong>{order.fulfilmentMethod === "DELIVERY" ? "Delivery" : order.fulfilmentMethod === "PICKUP" ? "Store pickup" : "Not specified"}</strong></div><div><small>Order total</small><strong>{formatMoney(order.total,order.currency)}</strong></div></div><div className="ba01-order-actions"><span className="ba01-status" data-status={order.status}>{order.statusLabel || "Order update"}</span>{order.trackingToken ? <Link className={completed ? "ba01-secondary" : "ba01-primary"} to={track(order)}>{completed ? "View order" : "Track order"}<ArrowRight size={15}/></Link> : <button className="ba01-secondary" onClick={()=>onSection("orders")}>My orders</button>}</div></article>;
}
export default function MarketplaceBuyerOverview({onSection}) {
  const store = useMarketplaceCustomerStore();
  const compact = useBuyerCompactViewport();
  const [message,setMessage] = useState("");
  const query = useQuery({queryKey:marketplaceQueryKeys.customerOrders(), queryFn:loadMarketplaceCustomerOrders, staleTime:60000,gcTime:900000,retry:1,refetchOnWindowFocus:false});
  const orders = Array.isArray(query.data?.orders) ? query.data.orders : [];
  const sorted = [...orders].sort((a,b)=>(Date.parse(b.placedAt)||0)-(Date.parse(a.placedAt)||0));
  const active = sorted.filter(o=>activeStatuses.has(o.status));
  const completed = sorted.filter(o=>o.status === "COMPLETED");
  const saved = store.wishlist.filter(i=>i?.seller?.slug && i.slug);
  const shortcuts = [[Package,"Track an order","Check your latest status", "orders"],[Heart,"Saved items","Resume shopping", "saved"],[UserRound,"Personal information","Manage your information", "details"],[Headphones,"Get support","Find help with an order", "orders"]];
  return <div className="ba01-overview">
    <div className="ba01-shortcuts">{shortcuts.map(([Icon,label,description,section])=><button type="button" key={label} onClick={()=>onSection(section)}><span className="ba01-icon"><Icon size={22}/></span><strong>{label}</strong><small>{description}</small></button>)}</div>
    <section aria-label="Active orders"><div className="ba01-section-heading"><div><h2>Active orders{!query.isPending && !query.isError ? ` (${active.length})` : ""}</h2><p>Orders in progress or requiring your action.</p></div><button className="ba01-text-action" onClick={()=>onSection("orders")}>View all orders <ArrowRight size={15}/></button></div>
    {query.isPending ? <div className="ba01-skeleton" aria-busy="true" aria-label="Loading orders"><span/><span/><span/></div> : query.isError ? <div className="ba01-card" role="alert">Could not load your orders. <button className="ba01-secondary" onClick={()=>query.refetch()}>Try again</button></div> : active.length ? <div className="ba01-card ba01-rows">{active.slice(0,compact?2:3).map(order=><OrderRow key={order.id} order={order} onSection={onSection}/>)}</div> : <div className="ba01-card ba01-empty"><Package size={24}/> No active orders. <Link to="/marketplace">Browse products</Link></div>}</section>
    <div className="ba01-pair"><section className="ba01-card"><div className="ba01-section-heading"><div><h2>Recent purchases</h2><p>Your latest completed orders.</p></div><button className="ba01-text-action" onClick={()=>onSection("orders")}>View all <ArrowRight size={15}/></button></div>{query.isPending ? <div className="ba01-skeleton" aria-busy="true" aria-label="Loading purchases"><span/><span/></div> : query.isError ? <p>Purchase history unavailable.</p> : completed.length ? completed.slice(0,2).map(order=><OrderRow key={order.id} order={order} completed onSection={onSection}/>) : <div className="ba01-empty"><Package size={24}/><span>No completed purchases yet.</span></div>}</section>
    <section className="ba01-card"><div className="ba01-section-heading"><div><h2>Saved items ({saved.length})</h2><p>Products you saved for later.</p></div><button className="ba01-text-action" onClick={()=>onSection("saved")}>View all <ArrowRight size={15}/></button></div><div className="ba01-saved">{saved.slice(0,2).map(item=><article key={item.key}><Link to={productPath(item)}><Thumb src={item.image?.url || item.image?.thumbnailUrl}/><strong>{item.title}</strong></Link><small>{item.seller.name}</small><div className="ba01-saved-price"><strong>{formatMoney(item.price,item.currency)}</strong><button className="ba01-primary" aria-label={`Add ${item.title} to cart`} disabled={item.seller.temporarilyClosed || !marketplaceProductAvailable(item)} onClick={()=>{const result=store.addToCart(item);setMessage(result.ok ? "Cart updated." : "Could not add this product. Check availability.");}}><ShoppingCart size={17}/></button></div></article>)}</div>{!saved.length && <p className="ba01-empty">No saved items yet.</p>}{message && <p role="status">{message}</p>}</section></div>
    <section className="ba01-support"><span className="ba01-icon"><Headphones size={23}/></span><div><h2>Need help with an order?</h2><p>Open an order to report an issue or view its details.</p></div><button className="ba01-secondary" onClick={()=>onSection("orders")}>Get support <ArrowRight size={15}/></button></section>
  </div>;
}
