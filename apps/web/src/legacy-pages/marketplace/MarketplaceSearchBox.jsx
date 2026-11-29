import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useQuery,
} from "@tanstack/react-query";
import {
  ArrowRight,
  Clock,
  X,
  LayoutGrid,
  Search,
  Store,
} from "lucide-react";
import {
  useNavigate,
} from "react-router-dom";

import {
  listMarketplaceProducts,
  listMarketplaceStores,
} from "../../services/marketplaceApi";
import {
  marketplaceQueryKeys,
} from "../../lib/marketplaceQueryKeys";

import "./MarketplaceSearchBox.css";

const MINIMUM_QUERY_LENGTH = 2;
const SUGGESTION_LIMIT = 6;
const SEARCH_DELAY = 250;

function cleanString(value) {
  return String(value || "").trim();
}

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

function productImageSource(product) {
  const image =
    product?.image ||
    product?.images?.[0] ||
    null;

  if (typeof image === "string") {
    return image;
  }

  return (
    image?.thumbnailUrl ||
    image?.url ||
    ""
  );
}

function formatMoney(value, currency) {
  if (value === null || value === undefined || value === "") return "";
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return "";
  }

  const code =
    cleanString(currency).toUpperCase();

  if (!code) {
    return new Intl.NumberFormat(
      "en",
      {
        maximumFractionDigits: 2,
      },
    ).format(amount);
  }

  try {
    return new Intl.NumberFormat(
      "en",
      {
        style: "currency",
        currency: code,
        currencyDisplay: "code",
      },
    )
      .format(amount)
      .replace(/\u00a0/g, " ");
  } catch {
    return `${code} ${amount.toLocaleString()}`;
  }
}

function productUrl(product) {
  const storeSlug =
    cleanString(product?.seller?.slug);
  const productSlug =
    cleanString(product?.slug);

  if (!storeSlug || !productSlug) {
    return "";
  }

  return `/marketplace/${encodeURIComponent(
    storeSlug,
  )}/${encodeURIComponent(productSlug)}`;
}

function searchResultsUrl(query) {
  const cleanQuery = cleanString(query);

  return cleanQuery
    ? `/marketplace/shop?search=${encodeURIComponent(
        cleanQuery,
      )}`
    : "/marketplace/shop";
}


const HISTORY_KEY = "storvex.marketplace.search.session.v1";
const readRecent = () => {
  try { const values=JSON.parse(sessionStorage.getItem(HISTORY_KEY)||"[]"); return Array.isArray(values)?values.filter(v=>typeof v==="string" && v.trim()).slice(0,8):[]; } catch { return []; }
};
function saveRecent(values) { try { sessionStorage.setItem(HISTORY_KEY,JSON.stringify(values)); } catch {} }
const unique = values => [...new Map(values.filter(Boolean).map(v=>[v.toLowerCase(),v])).values()];
export default function MarketplaceSearchBox({className="", value, onChange, onSubmit, placeholder="Search products, stores and categories"}) {
  const navigate=useNavigate(), rootRef=useRef(null), inputRef=useRef(null), panelRef=useRef(null), id=useId();
  const [focused,setFocused]=useState(false), [open,setOpen]=useState(false), [activeIndex,setActiveIndex]=useState(-1);
  const [recent,setRecent]=useState([]), [debouncedQuery,setDebouncedQuery]=useState(""), [geometry,setGeometry]=useState(null);
  const query=cleanString(value).slice(0,100), canSearch=query.length>=MINIMUM_QUERY_LENGTH;
  const showPanel=focused && open;
  useEffect(()=>{setActiveIndex(-1); if(!canSearch || !showPanel){setDebouncedQuery("");return;} const timer=setTimeout(()=>setDebouncedQuery(query),SEARCH_DELAY);return()=>clearTimeout(timer);},[query,canSearch,showPanel]);
  useEffect(()=>{
    if(!showPanel) return;
    const position=()=>{
      const rect=rootRef.current?.getBoundingClientRect(); if(!rect) return;
      const viewport=document.documentElement.clientWidth, mobile=viewport<=820;
      const width=Math.min(viewport-24,mobile?viewport-24:Math.max(760,Math.min(960,rect.width)));
      const left=Math.max(12,Math.min(viewport-width-12,mobile?12:rect.left));
      const top=rect.bottom+8, height=Math.max(0,Math.min(580,(window.visualViewport?.height||window.innerHeight)-top-12));
      setGeometry({left,top,width,maxHeight:height});
    };
    position(); window.addEventListener("resize",position);window.addEventListener("scroll",position,true);window.visualViewport?.addEventListener("resize",position);
    return()=>{window.removeEventListener("resize",position);window.removeEventListener("scroll",position,true);window.visualViewport?.removeEventListener("resize",position);};
  },[showPanel]);
  useEffect(()=>{const close=e=>{if(!rootRef.current?.contains(e.target)){setFocused(false);setOpen(false);setActiveIndex(-1);}};document.addEventListener("pointerdown",close);return()=>document.removeEventListener("pointerdown",close);},[]);
  const params=useMemo(()=>({search:debouncedQuery,page:1,limit:SUGGESTION_LIMIT,sort:"relevance"}),[debouncedQuery]);
  const enabled=showPanel && canSearch && debouncedQuery===query;
  const productsQuery=useQuery({queryKey:marketplaceQueryKeys.products(params),queryFn:({signal})=>listMarketplaceProducts(params,{signal}),enabled,staleTime:30000,retry:0,refetchOnWindowFocus:false});
  const storesQuery=useQuery({queryKey:["marketplace-search-stores",debouncedQuery],queryFn:({signal})=>listMarketplaceStores({search:debouncedQuery,page:1,limit:3},{signal}),enabled,staleTime:30000,retry:0,refetchOnWindowFocus:false});
  const loading=canSearch && (!enabled || productsQuery.isPending || storesQuery.isPending);
  const products=enabled && !productsQuery.isError ? (productsQuery.data?.products||[]).filter(p=>productUrl(p)).slice(0,6):[];
  const stores=enabled && !storesQuery.isError ? (storesQuery.data?.stores||[]).filter(s=>s.slug && s.name).slice(0,3):[];
  const categories=unique(products.flatMap(p=>[p.category,p.subcategory]).filter(c=>c && c.toLowerCase().includes(query.toLowerCase()))).slice(0,4);
  const productTitles=new Set(products.map(p=>cleanString(p.title).toLowerCase()));
  const categoryNames=new Set(categories.map(c=>c.toLowerCase()));
  const terms=unique(products.map(p=>cleanString(p.brand))).filter(t=>t.toLowerCase()!==query.toLowerCase() && !productTitles.has(t.toLowerCase()) && !categoryNames.has(t.toLowerCase()) && t.toLowerCase().includes(query.toLowerCase())).slice(0,3);
  const approximate=enabled && productsQuery.data?.searchInfo?.approximateOnly;
  const failed=enabled && (productsQuery.isError || storesQuery.isError);
  function close(){setOpen(false);setFocused(false);setActiveIndex(-1);}
  function remember(term){term=cleanString(term).slice(0,100);if(!term)return;const next=[term,...readRecent().filter(v=>v.toLowerCase()!==term.toLowerCase())].slice(0,8);saveRecent(next);setRecent(next);}
  function go(url,term){if(term)remember(term);close();if(window.location.pathname.startsWith("/marketplace/category/") || url.startsWith("/marketplace/shop"))window.location.assign(url);else navigate(url);}
  const sections=[];
  const option=(label,icon,action,extra={})=>({label,icon,action,...extra});
  if(!query){sections.push({title:"Recent searches",items:recent.map(t=>option(t,Clock,()=>go(searchResultsUrl(t),t),{recent:true}))});}
  else if(canSearch && !loading){
    if(terms.length)sections.push({title:approximate?"Try these searches":"Search suggestions",items:terms.map(t=>option(t,Search,()=>go(searchResultsUrl(t),t)))});
    if(products.length)sections.push({title:approximate?"Similar products":"Products",items:products.map(p=>option(p.title,Search,()=>go(productUrl(p),query),{product:p}))});
    if(stores.length)sections.push({title:"Stores",items:stores.map(s=>option(s.name,Store,()=>go(`/marketplace/stores/${encodeURIComponent(s.slug)}`,query),{store:s}))});
    if(categories.length)sections.push({title:"Categories",items:categories.map(c=>option(c,LayoutGrid,()=>go(searchResultsUrl(c),c)))});
    if(!products.length && !stores.length && !failed){const shorter=query.split(/\s+/).slice(0,-1).join(" ");sections.push({title:"Try another way",items:[...(shorter?[option(`Search for “${shorter}”`,Search,()=>go(searchResultsUrl(shorter),shorter))]:[]),option("Browse all products",LayoutGrid,()=>go("/marketplace/shop")),option("Explore stores",Store,()=>go("/marketplace/stores"))]});}
  }
  if(query)sections.push({title:"",items:[option(`View all results for “${query}”`,ArrowRight,()=>go(searchResultsUrl(query),query),{all:true})]});
  const items=sections.flatMap(section=>section.items);
  const active=activeIndex>=0 && activeIndex<items.length?activeIndex:-1;
  useEffect(()=>{if(active>=0)document.getElementById(`${id}-option-${active}`)?.scrollIntoView({block:"nearest"});},[active,id]);
  function onKey(event){if(event.nativeEvent?.isComposing)return;if(event.key==="Escape"){event.preventDefault();close();return;}if(!showPanel)return;
    if(["ArrowDown","ArrowUp"].includes(event.key)&&items.length){event.preventDefault();setActiveIndex(i=>event.key==="ArrowDown"?(i+1)%items.length:(i<=0?items.length-1:i-1));}
    if(event.key==="Enter"&&active>=0){event.preventDefault();items[active].action();}
    if(event.key==="Delete"&&active>=0&&items[active].recent){event.preventDefault();remove(items[active].label);}
  }
  function remove(term){const next=readRecent().filter(t=>t!==term);saveRecent(next);setRecent(next);setActiveIndex(-1);}
  function submit(event){event.preventDefault();go(searchResultsUrl(query),query);}
  let index=-1;
  const renderSection=section=> <div role="group" aria-label={section.title||"Full search"} key={section.title||"all"} className="ms-section">
          {section.title&&section.items.length?<div className="ms-section-title" aria-hidden="true">{section.title}</div>:null}
          {section.items.map(item=>{const i=++index;const Icon=item.icon,p=item.product,s=item.store;const image=p?productImageSource(p):s?.logoUrl;const status=p?.seller?.temporarilyClosed?"Store closed":({in_stock:"In stock",low_stock:"Low stock",out_of_stock:"Out of stock",unavailable:"Unavailable"}[p?.stockStatus||p?.availability]||"");return <div key={`${section.title}-${i}`} className="ms-row" role="presentation">
            <button type="button" role="option" id={`${id}-option-${i}`} aria-selected={active===i} className={cx("ms-option",p&&"ms-product",item.all&&"ms-all",active===i&&"is-active",item.recent&&"ms-recent")} onMouseDown={e=>e.preventDefault()} onPointerMove={()=>setActiveIndex(i)} onClick={item.action}>
              {p||s?<span className="smh-searchbox-image">{image?<img src={image} alt="" loading="lazy" decoding="async"/>:<Icon size={19}/>}</span>:item.all?null:<Icon size={17} aria-hidden="true"/>}
              <span className="ms-copy"><strong>{item.label}</strong>{p?<small>{[p.seller?.name,p.category].filter(Boolean).join(" / ")}</small>:s?<small>Marketplace store</small>:null}</span>
              {p?<span className="ms-price"><strong>{formatMoney(p.price,p.currency)}</strong>{status?<small className={status==="In stock"?"ms-in-stock":status==="Low stock"?"ms-low-stock":""}>{status}</small>:null}</span>:!item.recent?<ArrowRight size={16} aria-hidden="true"/>:null}
            </button>
            {item.recent?<button type="button" className="ms-remove" aria-label={`Remove recent search ${item.label}`} onClick={()=>remove(item.label)}><X size={16}/></button>:null}
          </div>;})}
        </div>;
  return <div ref={rootRef} className={cx("smh-searchbox-shell",showPanel&&"is-open")} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)){close();}}}>
    <form className={cx(className,"smh-searchbox-form")} onSubmit={submit} role="search">
      <Search size={19} aria-hidden="true"/>
      <input ref={inputRef} value={value} maxLength={100} onChange={e=>{onChange?.(e.target.value);setFocused(true);setOpen(true);}} onFocus={()=>{setRecent(readRecent());setFocused(true);setOpen(true);}} onKeyDown={onKey} placeholder="Search products, stores and categories" aria-label="Search products, stores and categories" role="combobox" aria-autocomplete="list" aria-expanded={showPanel} aria-controls={showPanel?`${id}-list`:undefined} aria-activedescendant={showPanel&&active>=0?`${id}-option-${active}`:undefined} autoComplete="off" spellCheck="false"/>
      <button type="submit">Search</button>
    </form>
    {showPanel&&geometry?<div ref={panelRef} className={cx("smh-searchbox-panel smh-searchbox-premium",geometry.maxHeight<180&&"ms-short-panel")} style={geometry}>
      <div className="smh-searchbox-heading"><div><strong>{query?"Search marketplace":"Find what you need"}</strong><span className="ms-scope">Search products, stores and categories</span></div>{!query&&recent.length>0?<button className="ms-text-action" type="button" onClick={()=>{saveRecent([]);setRecent([]);setActiveIndex(-1);}}>Clear all</button>:null}</div>
      <div id={`${id}-list`} role="listbox" aria-label="Search suggestions" className="ms-options">
        <div className="ms-scroll">
      {loading?<div className="smh-searchbox-loading" aria-label="Loading suggestions" aria-busy="true">{[0,1,2].map(n=><div key={n}><i/><span><b/><small/></span></div>)}</div>:null}
      {failed&&!loading?<div className="smh-searchbox-error"><span>Some suggestions could not be loaded.</span> You can still search the marketplace.</div>:null}
      {!query&&!recent.length?<div className="ms-hint">Your recent searches will appear here during this browsing session.</div>:null}
      {query&&!canSearch?<div className="ms-hint">Type at least two characters for suggestions.</div>:null}
      {canSearch&&!loading&&!failed&&!products.length&&!stores.length?<div className="ms-hint" role="status">No matches for “{query}”. Try fewer words or browse the marketplace.</div>:null}

          {sections.filter(section=>section.title).map(renderSection)}
        </div>
        {sections.filter(section=>!section.title).map(renderSection)}
      </div>
    </div>:null}
  </div>;
}
