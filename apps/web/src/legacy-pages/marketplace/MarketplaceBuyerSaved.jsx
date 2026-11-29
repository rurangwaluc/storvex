import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Search, ChevronDown, ChevronLeft, ChevronRight, ShoppingCart, ShoppingBag, Heart, MoreHorizontal, Trash2, GitCompareArrows } from "lucide-react";
import { getMarketplaceProduct } from "../../services/marketplaceApi";
import { marketplaceProductKey, syncMarketplaceProductSnapshots, useMarketplaceCustomerStore } from "./marketplaceCustomerStore";
import { formatMoney } from "./MarketplaceHome";
import "./MarketplaceBuyerSaved.css";

import { useBuyerListing, BuyerPagination } from "./MarketplaceBuyerPagination";
const SORTS = [["newest","Date added: newest"],["oldest","Date added: oldest"],["name","Product name"]];
function href(item) { return `/marketplace/${encodeURIComponent(item.seller.slug)}/${encodeURIComponent(item.slug)}`; }
async function currentProduct(item) {
  const response = await getMarketplaceProduct(item.seller.slug, item.slug);
  const product = response?.product;
  if (!product || !product.seller) {
    throw new Error("Product unavailable");
  }
  if (response?.store?.temporarilyClosed) {
    return validateSavedProduct({
      ...product,
      seller: {
        ...product.seller,
        temporarilyClosed: true,
      },
    }, item);
  }
  return validateSavedProduct(product, item);
}
function validateSavedProduct(product, item) {
  if (!product || marketplaceProductKey(product) !== item.key || !Number.isFinite(Number(product.price)) || product.price == null || !product.currency) throw new Error("Product unavailable");
  return product;
}
function available(product) { return product?.availability === "in_stock" && !product?.seller?.temporarilyClosed; }
function SavedRow({item, store, announce}) {
  const query = useQuery({queryKey:["ba03-saved-current",item.key],queryFn:()=>currentProduct(item),staleTime:0,refetchOnMount:"always",refetchOnWindowFocus:true,retry:false});
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const menu=useRef(null);
  const product=query.data;
  const display=product || item;
  const verified=query.isSuccess && !query.isFetching;
  const canAdd=verified && available(product);
  const stock= query.isFetching ? "Checking availability" : !verified ? "Availability not confirmed" : product.seller?.temporarilyClosed ? "Store closed" : product.availability === "in_stock" ? "In stock" : product.availability === "out_of_stock" ? "Out of stock" : "Unavailable";
  const image=display.images?.[0] || display.image;
  async function add() {
    if (lock.current) return;
    lock.current=true;setBusy(true);
    try {
      const fresh=await currentProduct(item);
      syncMarketplaceProductSnapshots([fresh]);
      if(!available(fresh)) { announce("This product is currently unavailable."); return; }
      if(Number(fresh.price)!==Number(product?.price)||fresh.currency!==product?.currency) { await query.refetch(); announce("Price changed. Review the current price before adding to cart."); return; }
      const result=store.addToCart(fresh);
      announce(result.ok ? "Added to your cart." : "Unable to add this product to your cart.");
    } catch { announce("Unable to verify product availability. Please try again."); }
    finally {lock.current=false;setBusy(false);}
  }
  return <article className="ba-saved-row">
    <Link className="ba-saved-image" to={href(item)} aria-label={`View ${display.title}`}>{image?.url?<img src={image.url} alt={image.altText||display.title} loading="lazy"/>:<ShoppingBag size={26}/>}</Link>
    <div className="ba-saved-info"><Link to={href(item)}>{display.title}</Link><span>{display.seller?.name || item.seller.name}</span><strong>{formatMoney(display.price,display.currency)}</strong>{!verified && <small>Last known price</small>}<span className="ba-saved-stock" data-available={canAdd}>{stock}</span></div>
    <div className="ba-saved-actions"><Link className="ba-saved-secondary" to={href(item)}>View product</Link><button className="ba-saved-primary" type="button" disabled={!canAdd||busy} onClick={add}><ShoppingCart size={16}/>{busy?"Adding…":store.isInCart(item.key)?"Add another":"Add to cart"}</button><details className="ba-saved-menu" ref={menu} onKeyDown={e=>{if(e.key==="Escape"){menu.current.open=false;menu.current.querySelector("summary").focus();}}}><summary aria-label={`More actions for ${display.title}`}><MoreHorizontal size={20}/></summary><div><button type="button" onClick={()=>{menu.current.open=false;const result=store.toggleCompare(display);announce(result.reason==="LIMIT"?"You can compare up to four products.":result.reason==="CATEGORY"?"Choose products from the same category.":result.active?"Added to compare.":"Removed from compare.");}}><GitCompareArrows size={16}/>{store.isInCompare(item.key)?"Remove from compare":"Compare"}</button><button type="button" onClick={()=>{store.removeFromWishlist(item.key);announce("Removed from saved items.");}}><Trash2 size={16}/>Remove</button></div></details></div>
  </article>;
}
export default function MarketplaceBuyerSaved() {
  const store=useMarketplaceCustomerStore();
  const [search,setSearch]=useState("");const [sort,setSort]=useState("newest");const [message,announce]=useState("");const [ready,setReady]=useState(false);
  const sortMenu=useRef(null);
  useEffect(()=>{setReady(true);},[]);
  useEffect(()=>{function close(e){document.querySelectorAll(".ba-saved details[open]").forEach(menu=>{if(!menu.contains(e.target)) menu.open=false;});}document.addEventListener("pointerdown",close);return()=>document.removeEventListener("pointerdown",close);},[]);
  const filtered=store.wishlist.filter(item=>[item.title,item.seller?.name].some(value=>String(value||"").toLowerCase().includes(search.trim().toLowerCase())));
  // Wishlist append order is preserved by the existing store; updatedAt is not a saved date.
  if(sort==="newest") filtered.reverse(); else if(sort==="name") filtered.sort((a,b)=>String(a.title).localeCompare(String(b.title)));
  const listing=useBuyerListing(filtered.length);
  const {setPage,start,end}=listing;
  return <section className="ba-saved" aria-label="Saved items">
    <div className="ba-saved-toolbar"><label><Search size={17}/><input type="search" aria-label="Search saved items" placeholder="Search saved items…" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></label><details ref={sortMenu} className="ba-saved-sort ba-saved-menu" onKeyDown={e=>{if(e.key==="Escape"){sortMenu.current.open=false;sortMenu.current.querySelector("summary").focus();}}}><summary>{SORTS.find(([key])=>key===sort)[1]}<ChevronDown size={16}/></summary><div>{SORTS.map(([key,text])=><button type="button" key={key} aria-pressed={sort===key} onClick={()=>{setSort(key);setPage(1);sortMenu.current.open=false;sortMenu.current.querySelector("summary").focus();}}>{text}</button>)}</div></details></div>
    <p role="status" className="ba-saved-feedback">{message}</p>
    {!ready?<div className="ba-saved-skeleton" role="status" aria-label="Loading saved items"><span/><span/></div>:!store.wishlist.length?<div className="ba-saved-empty"><Heart size={28}/><strong>No saved items yet</strong><p>Save products using the heart button to find them here.</p><Link className="ba-saved-primary" to="/marketplace/shop">Browse products</Link></div>:!filtered.length?<div className="ba-saved-empty"><strong>No matching items</strong><button type="button" className="ba-saved-secondary" onClick={()=>{setSearch("");setPage(1);}}>Clear search</button></div>:<><div className="ba-saved-list">{filtered.slice(start,end).map(item=><SavedRow key={item.key} item={item} store={store} announce={announce}/>)}</div><BuyerPagination total={filtered.length} listing={listing} singular="item" plural="items"/></>}
  </section>;
}
