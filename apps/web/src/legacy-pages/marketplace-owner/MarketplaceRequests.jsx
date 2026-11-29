/* STORVEX_MP02R_RESPONSIVE_APPROVED */
/* STORVEX_MP02_VISUAL_ACCEPTANCE_V3 */
/* STORVEX_MP02_FINAL_ORDERS */

import { useQuery } from "@tanstack/react-query";
import { useEffect,useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  ShoppingBag,Clock,CheckCircle2,ClipboardList,
  Search,ChevronLeft,ChevronRight,
  Package,Truck,Store,SlidersHorizontal,CalendarDays,MoreHorizontal,Copy,UserRound
} from "lucide-react";

import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";

import {
  listOwnerMarketplaceRequests
} from "../../services/marketplaceOwnerApi";

import PremiumFilterSelect from "../inventory/PremiumFilterSelect";
import MarketplaceOwnerHeader from "./MarketplaceOwnerHeader";
import "./MarketplaceOwner.css";

const STATUS_OPTIONS=[
  {value:"ALL",label:"All statuses"},
  {value:"IN_PROGRESS",label:"In progress"},
  {value:"REQUESTED",label:"New"},
  {value:"CONFIRMED",label:"Confirmed"},
  {value:"PREPARING",label:"Preparing"},
  {value:"READY_FOR_PICKUP",label:"Ready for pickup"},
  {value:"OUT_FOR_DELIVERY",label:"Out for delivery"},
  {value:"DELIVERY_FAILED",label:"Delivery failed"},
  {value:"COMPLETED",label:"Completed"},
  {value:"REJECTED",label:"Rejected"},
  {value:"CANCELLED",label:"Cancelled"}
];

const QUICK_FILTERS=[
  {value:"ALL",label:"All orders"},
  {value:"REQUESTED",label:"New"},
  {value:"IN_PROGRESS",label:"In progress"},
  {value:"COMPLETED",label:"Completed"},
  {value:"CANCELLED",label:"Cancelled"}
];

const METRICS=[
  {key:"newRequests",label:"New orders",icon:ShoppingBag,kind:"new"},
  {key:"activeRequests",label:"In progress",icon:Clock,kind:"progress"},
  {key:"completedRequests",label:"Completed",icon:CheckCircle2,kind:"completed"},
  {key:"totalRequests",label:"Total orders",icon:ClipboardList,kind:"total"}
];

function usePageSize(){
  const [size,setSize]=useState(10);
  useEffect(()=>{
    const workspace=document.querySelector(".svx-mp02-orders .svx-market-owner-shell");
    if(!workspace) return;
    const update=()=>setSize(workspace.getBoundingClientRect().width<=880?5:10);
    update();
    const observer=new ResizeObserver(update);
    observer.observe(workspace);
    return ()=>observer.disconnect();
  },[]);
  return size;
}

function money(value,currency){
  const number=Number(value);

  if(value==null || !Number.isFinite(number)) return "—";

  return `${currency||"RWF"} ${number.toLocaleString("en-US",{
    maximumFractionDigits:2
  })}`;
}

function OrderDate({value,timezone}){
  if(!value) return <span>—</span>;

  const date=new Date(value);

  if(Number.isNaN(date.getTime())) return <span>—</span>;

  let zone=timezone||"Africa/Kigali";

  try{
    new Intl.DateTimeFormat("en-GB",{timeZone:zone});
  }catch{
    zone="UTC";
  }

  const day=new Intl.DateTimeFormat("en-GB",{
    day:"2-digit",month:"short",year:"numeric",timeZone:zone
  }).format(date);

  const time=new Intl.DateTimeFormat("en-GB",{
    hour:"2-digit",minute:"2-digit",hour12:false,timeZone:zone
  }).format(date);

  return (
    <time dateTime={date.toISOString()} title={zone}>
      <CalendarDays className="svx-mp02r-date-icon" size={15} aria-hidden="true"/>
      <strong>{day}</strong>
      <span>{time}</span>
    </time>
  );
}

function ItemPhoto({item}){
  const url=item?.productImageSnapshot;
  const [failed,setFailed]=useState("");

  return (
    <div className="svx-mp02-item-photo">
      {url && url!==failed?(
        <img
          src={url}
          alt=""
          loading="lazy"
          onError={()=>setFailed(url)}
        />
      ):(
        <Package size={20} strokeWidth={1.6}/>
      )}
    </div>
  );
}

function Status({value}){
  const label=STATUS_OPTIONS.find(
    option=>option.value===value
  )?.label||"Unknown";

  return (
    <span className={
      "svx-market-owner-status is-"+String(value||"").toLowerCase()
    }>
      {label}
    </span>
  );
}

function Skeleton({count}){
  return (
    <div aria-busy="true" aria-label="Loading orders">
      {Array.from({length:count},(_,index)=>(
        <div key={index} className="svx-mp02-order-skeleton">
          {Array.from({length:8},(_,column)=>(
            <div key={column}>
              <i/>
              <i/>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function MarketplaceRequests(){
  const navigate=useNavigate();
  const responsiveSize=usePageSize();

  const [search,setSearch]=useState("");
  const [term,setTerm]=useState("");
  const [status,setStatus]=useState("ALL");
  const [page,setPage]=useState(1);
  const [period,setPeriod]=useState("ALL");
  const [desktopSize,setDesktopSize]=useState(10);
  const [copyNotice,setCopyNotice]=useState("");
  const [filters,setFilters]=useState(false);
  const size=responsiveSize===5?5:desktopSize;

  useEffect(()=>{
    const timer=setTimeout(()=>{
      setTerm(search.trim());
      setPage(1);
    },250);

    return ()=>clearTimeout(timer);
  },[search]);

  useEffect(()=>{
    setPage(1);
  },[size]);

  useEffect(()=>{
    function closeMenus(event){
      document.querySelectorAll(".svx-mp02-context[open]").forEach(menu=>{
        if(event.type==="keydown"?event.key==="Escape":!menu.contains(event.target)) menu.open=false;
      });
    }
    document.addEventListener("pointerdown",closeMenus);
    document.addEventListener("keydown",closeMenus);
    return ()=>{document.removeEventListener("pointerdown",closeMenus);document.removeEventListener("keydown",closeMenus);};
  },[]);

  function changeStatus(value){
    setStatus(value);
    setPage(1);
  }

  const params={
    q:term||undefined,
    status:status==="ALL"||status==="IN_PROGRESS"?undefined:status,
    statusGroup:status==="IN_PROGRESS"?status:undefined,
    period:period==="ALL"?undefined:period,
    take:size,
    skip:(page-1)*size
  };

  const result=useQuery({
    queryKey:marketplaceQueryKeys.ownerRequestList(params),
    queryFn:()=>listOwnerMarketplaceRequests(params),
    staleTime:0,
    retry:1,
    refetchOnWindowFocus:false
  });

  // Keep the overview independent of the active list filter.
  const overview=useQuery({
    queryKey:marketplaceQueryKeys.ownerRequestList({take:1,skip:0}),
    queryFn:()=>listOwnerMarketplaceRequests({take:1,skip:0}),
    staleTime:0,
    retry:1
  });

  const rows=result.data?.requests||[];
  const total=Number(result.data?.page?.total||0);
  const pages=Math.max(1,Math.ceil(total/size));
  const summary=overview.data?.summary;
  const loading=result.isPending||search.trim()!==term;

  useEffect(()=>{
    if(result.data && page>pages) setPage(pages);
  },[result.data,page,pages]);

  const first=total?(page-1)*size+1:0;
  const last=total?Math.min((page-1)*size+rows.length,total):0;

  const numberedPages=Array.from(
    new Set([1,page-1,page,page+1,pages])
  ).filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b);

  return (
    <div className="svx-market-owner-page svx-mp02-orders">
      <div className="svx-market-owner-shell">
        <MarketplaceOwnerHeader/>

        <div className="svx-mp02-section-heading">
          <h2>Orders overview</h2>
        </div>

        <section className="svx-market-owner-summary"
          aria-label="Orders overview">

          {METRICS.map(({key,label,icon:Icon,kind})=>(
            <article
              key={key}
              className={"svx-mp02-metric is-"+kind}
            >
              <div className="svx-mp02-metric-icon">
                <Icon size={23} strokeWidth={1.8}/>
              </div>

              <span>{label}</span>

              <strong>
                {overview.isPending?(
                  <i className="svx-mp02-metric-skeleton"/>
                ):overview.isError?"—":summary?.[key]??"—"}
              </strong>
            </article>
          ))}
        </section>

        <section className="svx-market-owner-toolbar">

          <div className="svx-mp02-toolbar-row">

            <div className="svx-market-owner-search">
              <Search size={18}/>
              <input
                value={search}
                onChange={e=>setSearch(e.target.value)}
                placeholder="Search orders, customers or products..."
                aria-label="Search orders"
              />
            </div>

            <div className="svx-mp02-period">
              <PremiumFilterSelect label="Date range" value={period}
                options={[{value:"ALL",label:"All time"},{value:"7",label:"Last 7 days"},{value:"30",label:"Last 30 days"},{value:"90",label:"Last 90 days"}]}
                onChange={value=>{setPeriod(value);setPage(1);}}/>
            </div>
            <button
              type="button"
              className="svx-mp02-filter-toggle"
              aria-expanded={filters}
              onClick={()=>setFilters(value=>!value)}
            >
              <SlidersHorizontal size={16}/>
              Filters
            </button>
          </div>

          {filters&&(
            <div className="svx-mp02-filter-panel">
              <PremiumFilterSelect
                label="Order status"
                value={status}
                options={STATUS_OPTIONS}
                onChange={changeStatus}
              />

              <button type="button"
                onClick={()=>{
                  changeStatus("ALL");
                  setSearch("");
                  setTerm("");
                  setPeriod("ALL");
                }}
              >
                Clear filters
              </button>
            </div>
          )}

          <div className="svx-mp02-quick-filters">
            {QUICK_FILTERS.map(filter=>(
              <button
                key={filter.value}
                type="button"
                aria-pressed={status===filter.value}
                className={status===filter.value?"is-active":""}
                onClick={()=>changeStatus(filter.value)}
              >
                {filter.label}
              </button>
            ))}

            {!QUICK_FILTERS.some(x=>x.value===status)&&(
              <button
                type="button"
                className="is-active"
                onClick={()=>changeStatus("ALL")}
              >
                {STATUS_OPTIONS.find(x=>x.value===status)?.label} ×
              </button>
            )}
          </div>
        </section>

        <span className="svx-mp02-sr-only" role="status">{copyNotice}</span>
        <section className="svx-mp02-order-table">

          <div className="svx-mp02-order-head" aria-hidden="true">
            <span>Order #</span>
            <span>Customer</span>
            <span>Items</span>
            <span>Fulfilment</span>
            <span>Total</span>
            <span>Status</span>
            <span>Date &amp; time</span>
            <span>Actions</span>
          </div>

          {loading?(
            <Skeleton count={size}/>
          ):result.isError?(
            <div className="svx-market-owner-empty" role="alert">
              <h2>Unable to load orders</h2>
              <button type="button" onClick={()=>result.refetch()}>
                Try again
              </button>
            </div>
          ):rows.length===0?(
            <div className="svx-market-owner-empty">
              <ShoppingBag size={32}/>
              <h2>No matching orders</h2>
              <p>New customer orders will appear here.</p>
            </div>
          ):(
            rows.map(order=>{
              const item=order.items?.[0];
              const count=Number(order._count?.items||0);
              const delivery=order.fulfilmentMethod==="DELIVERY";
              const FulfilmentIcon=delivery?Truck:Store;

              return (
                <div className="svx-mp02-row-wrap" key={order.id}>
                <button
                  type="button"
                  className="svx-mp02-order-row"
                  onClick={()=>navigate(
                    `/app/marketplace/requests/${order.id}`
                  )}
                >
                  <div className="svx-mp02-order-reference">
                    <ItemPhoto item={item}/>
                    <strong>{order.requestNumber}</strong>
                  </div>

                  <div className="svx-mp02-customer">
                    <UserRound className="svx-mp02r-customer-icon" size={15} aria-hidden="true"/>
                    <strong>{order.customerName||"—"}</strong>
                    <span>
                      {order.customerPhone||order.customerEmail||"—"}
                    </span>
                  </div>

                  <div className="svx-mp02-order-item">
                    <div>
                      <strong>
                        {item?.productTitleSnapshot||"Order items"}
                      </strong>
                      <span>
                        {item?`${item.quantity} requested`:"No preview"}
                        {count>1?` / +${count-1} more`:""}
                      </span>
                    </div>
                  </div>

                  <div className="svx-mp02-fulfilment">
                    <FulfilmentIcon size={15}/>
                    <strong>{delivery?"Delivery":"Store pickup"}</strong>
                  </div>

                  <div className="svx-mp02-order-total">
                    <strong>{money(order.total,order.currency)}</strong>
                  </div>

                  <div className="svx-mp02-order-status">
                    <Status value={order.status}/>
                  </div>

                  <div className="svx-mp02-order-date">
                    <OrderDate
                      value={order.submittedAt}
                      timezone={order.sellerTimezone}
                    />
                    <ChevronRight className="svx-mp02r-date-arrow" size={17} aria-hidden="true"/>
                  </div>


                </button>
                <details className="svx-mp02-context">
                  <summary aria-label={`Actions for ${order.requestNumber}`}><MoreHorizontal size={17}/></summary>
                  <div className="svx-mp02-context-panel">
                    <button type="button" onClick={()=>navigate(`/app/marketplace/requests/${order.id}`)}>Open order</button>
                    <button type="button" onClick={async event=>{
                      const details=event.currentTarget.closest("details");
                      try {await navigator.clipboard.writeText(String(order.requestNumber));setCopyNotice("Order reference copied");}
                      catch {setCopyNotice("Unable to copy order reference");}
                      if(details) details.open=false;
                    }}><Copy size={14}/> Copy reference</button>
                  </div>
                </details>
                </div>
              );
            })
          )}

          {!loading&&!result.isError&&total>0&&(
            <footer className="svx-mp02-pagination">

              <span>
                Showing {first}–{last} of {total} orders
              </span>

              <div className="svx-mp02-footer-controls">
                {responsiveSize!==5&&<div className="svx-mp02-page-size">
                  <PremiumFilterSelect label="Rows per page" value={String(desktopSize)}
                    options={[{value:"5",label:"5"},{value:"10",label:"10"}]}
                    onChange={value=>{setDesktopSize(Number(value));setPage(1);}}/>
                </div>}
              {pages>1&&(
                <div className="svx-mp02-page-controls">

                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={page===1}
                    onClick={()=>setPage(n=>n-1)}
                  >
                    <ChevronLeft size={16}/>
                  </button>

                  <div className="svx-mp02-page-numbers">
                    {numberedPages.map((number,index)=>(
                      <span key={number}>
                        {index>0&&number-numberedPages[index-1]>1&&(
                          <small>…</small>
                        )}
                        <button
                          type="button"
                          aria-current={page===number?"page":undefined}
                          className={page===number?"is-active":""}
                          onClick={()=>setPage(number)}
                        >
                          {number}
                        </button>
                      </span>
                    ))}
                  </div>

                  <span className="svx-mp02-mobile-page">
                    Page {page} of {pages}
                  </span>

                  <button
                    type="button"
                    aria-label="Next page"
                    disabled={page>=pages}
                    onClick={()=>setPage(n=>n+1)}
                  >
                    <ChevronRight size={16}/>
                  </button>
                </div>
              )}
              </div>
            </footer>
          )}

        </section>
      </div>
    </div>
  );
}
