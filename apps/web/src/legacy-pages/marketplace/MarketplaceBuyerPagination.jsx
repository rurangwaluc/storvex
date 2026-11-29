import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { listingWindow, pageNumbers } from "./buyerListingWindow.mjs";
import "./MarketplaceBuyerPagination.css";

export function useBuyerCompactViewport() {
  const [compact,setCompact]=useState(false);
  useEffect(()=>{
    const media=window.matchMedia("(max-width: 767px)");
    const update=()=>setCompact(media.matches);
    update(); media.addEventListener("change",update);
    return ()=>media.removeEventListener("change",update);
  },[]);
  return compact;
}
export function useBuyerListing(total) {
  const compact=useBuyerCompactViewport();
  const size=compact?5:10;
  const [offset,setOffset]=useState(0);
  const window=listingWindow(total,offset,size);
  useEffect(()=>{ if(offset>=total&&offset!==window.start) setOffset(window.start); },[offset,total,window.start]);
  return {...window,setPage:n=>setOffset((Math.max(1,Math.min(n,window.pages))-1)*size)};
}
export function BuyerPagination({total,listing,singular,plural}) {
  if(!total)return null;
  const {start,end,current,pages,setPage}=listing;
  const numbers=pageNumbers(pages,current);
  return <div className="ba-shared-pagination"><span aria-live="polite">Showing {start+1}–{end} of {total} {total===1?singular:plural}</span>{pages>1&&<nav aria-label={`${plural} pages`}><button type="button" aria-label="Previous page" disabled={current===1} onClick={()=>setPage(current-1)}><ChevronLeft size={16}/></button>{numbers.map((n,i)=><span key={n}>{i>0&&n-numbers[i-1]>1&&<span aria-hidden="true">…</span>}<button type="button" aria-label={`Page ${n}`} aria-current={n===current?"page":undefined} onClick={()=>setPage(n)}>{n}</button></span>)}<button type="button" aria-label="Next page" disabled={current===pages} onClick={()=>setPage(current+1)}><ChevronRight size={16}/></button></nav>}</div>;
}
