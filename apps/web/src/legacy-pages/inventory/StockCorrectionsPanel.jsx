import useTenantDateTime from "../../hooks/useTenantDateTime";

/* STORVEX_C024_UNIFIED_CORRECTION_DETAILS */

import {
  getInventoryProductImages as unifiedInventoryImages,
  getProductImageUrl as unifiedImageUrl
} from "../../utils/productImages";

import {
  getProductById as unifiedProductDetails
} from "../../services/inventoryApi";

import {
  getActiveBranchId as unifiedActiveBranch
} from "../../services/apiClient";

import {
  useState as useUnifiedImageState
} from "react";

import {
  useQuery as useUnifiedImageQuery
} from "@tanstack/react-query";

import {
  Boxes as UnifiedImageFallback,
  ArrowRight as UnifiedChangeArrow,
  History as UnifiedHistoryIcon
} from "lucide-react";


import PremiumFilterSelect from "./PremiumFilterSelect";
import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {
  Search,Plus,X,Boxes,Clock,CheckCircle2,
  XCircle,ChevronRight,ArrowLeft,ClipboardCheck
} from "lucide-react";

import {
  getProducts,
  listInventoryCorrections,
  submitInventoryCorrection,
  decideInventoryCorrection
} from "../../services/inventoryApi";

import {getActiveBranchId} from "../../services/apiClient";
import {stockAdjustmentReasons} from "../../lib/stockAdjustmentReasons";
import "./StockCorrectionsPanel.css";

const TYPES={
  STOCK_QUANTITY:"Stock quantity",
  SELLING_PRICE:"Selling price",
  PURCHASE_COST:"Purchase cost"
};

const STATUS={
  PENDING:"Pending",
  APPLIED:"Applied",
  REJECTED:"Rejected",
  RECORDED:"Recorded"
};

const newForm=()=>({
  kind:"STOCK_QUANTITY",
  requestedValue:"",
  reason:"PHYSICAL_COUNT",
  explanation:"",
  evidenceReference:""
});

function format(value,kind) {
  if(value==null || value==="") return "—";

  const number=Number(value);

  if(!Number.isFinite(number)) return "—";

  const formatted=number.toLocaleString("en-US",{
    maximumFractionDigits:6
  });

  return kind==="STOCK_QUANTITY"
    ? formatted
    : `${formatted} RWF`;
}

function photoUrl(product) {
  return [
    product?.imageUrl,
    product?.thumbnailUrl,
    product?.image?.url,
    product?.images?.find(image=>image?.isPrimary)?.url,
    product?.images?.[0]?.url,
    typeof product?.images?.[0]==="string"
      ?product.images[0]:null
  ].find(value=>typeof value==="string" && value.trim());
}

function ProductThumb({product}) {
  const url=photoUrl(product);

  return (
    <span className="svx-correction-photo">
      <Boxes size={21} aria-hidden="true"/>
      {url && <img
        key={url}
        src={url}
        alt=""
        loading="lazy"
        onError={e=>{e.currentTarget.style.display="none";}}
      />}
    </span>
  );
}

function ProductIdentity({product}) {
  return (
    <span className="svx-correction-product">
      <ProductThumb product={product}/>
      <span className="svx-correction-product-copy">
        <strong>{product.name || product.productName}</strong>
        <small>
          {[product.brand,product.category]
            .filter(Boolean).join(" / ")}
        </small>
      </span>
    </span>
  );
}

function Badge({status}) {
  return (
    <span className={
      `svx-correction-badge is-${status.toLowerCase()}`
    }>
      {STATUS[status] || status}
    </span>
  );
}

function Drawer({title,subtitle,children,footer,onClose,busy,review=false}) {
  const [entered,setEntered]=useState(false);
  const dialog=useRef(null);
  const closing=useRef(false);
  const timer=useRef(null);

  function close() {
    if(busy || closing.current) return;

    closing.current=true;
    setEntered(false);

    const reduced=window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    timer.current=setTimeout(onClose,reduced?0:280);
  }

  useEffect(()=>{
    const previous=document.activeElement;

    dialog.current?.showModal();

    const frame=requestAnimationFrame(
      ()=>requestAnimationFrame(()=>setEntered(true))
    );

    return ()=>{
      cancelAnimationFrame(frame);
      clearTimeout(timer.current);
      dialog.current?.close();
      previous?.focus?.();
    };
  },[]);

  return createPortal(
    <dialog
      ref={dialog}
      aria-label={title}
      className={`svx-correction-drawer ${review?"svx-correction-review":""} ${entered?"is-entered":""}`}
      onCancel={event=>{
        event.preventDefault();
        close();
      }}
      onClick={event=>{
        if(event.target===dialog.current){
          const r=dialog.current.getBoundingClientRect();

          if(
            event.clientX<r.left ||
            event.clientX>r.right ||
            event.clientY<r.top ||
            event.clientY>r.bottom
          ) close();
        }
      }}
    >
      <header>
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          type="button"
          className="svx-correction-icon"
          aria-label="Close drawer"
          onClick={close}
          disabled={busy}
        >
          <X size={20}/>
        </button>
      </header>

      <div className="svx-correction-drawer-body">
        {children}
      </div>

      <footer>
        <button
          type="button"
          className="svx-correction-secondary"
          onClick={close}
          disabled={busy}
        >
          {footer?"Cancel":"Close"}
        </button>
        {footer}
      </footer>
    </dialog>,
    document.body
  );
}

function Skeleton({count=5}) {
  return (
    <div aria-busy="true" aria-label="Loading corrections">
      {Array.from({length:count},(_,i)=>(
        <div className="svx-correction-skeleton-row" key={i}>
          <span/>
          <div><span/><span/></div>
          <span/>
        </div>
      ))}
    </div>
  );
}

export default function StockCorrectionsPanel() {
  const client=useQueryClient();
  const {formatDateTime}=useTenantDateTime();

  const [branch,setBranch]=useState(
    ()=>getActiveBranchId() || ""
  );

  const [epoch,setEpoch]=useState(0);
  const [search,setSearch]=useState("");
  const [term,setTerm]=useState("");
  const [status,setStatus]=useState("");
  const [kind,setKind]=useState("");
  const [offset,setOffset]=useState(0);
  const [pageSize,setPageSize]=useState(()=>typeof window!=="undefined" && window.matchMedia("(max-width: 640px)").matches?5:10);
  useEffect(()=>{
    const media=window.matchMedia("(max-width: 640px)");
    const update=()=>{setPageSize(media.matches?5:10);setOffset(0);};
    media.addEventListener("change",update);
    return ()=>media.removeEventListener("change",update);
  },[]);

  const [drawer,setDrawer]=useState(null);
  const [product,setProduct]=useState(null);
  const [productSearch,setProductSearch]=useState("");
  const [productTerm,setProductTerm]=useState("");
  const [productCursor,setProductCursor]=useState(null);

  const [form,setForm]=useState(newForm);
  const [decisionNote,setDecisionNote]=useState("");
  const [acquisitionCost,setAcquisitionCost]=useState("");
  const [acquisitionEvidence,setAcquisitionEvidence]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");

  const generation=useRef(0);

  useEffect(()=>{
    const timer=setTimeout(()=>{
      setTerm(search.trim());
      setOffset(0);
    },250);

    return ()=>clearTimeout(timer);
  },[search]);

  useEffect(()=>{
    const timer=setTimeout(()=>{
      setProductTerm(productSearch.trim());
      setProductCursor(null);
    },250);

    return ()=>clearTimeout(timer);
  },[productSearch]);

  useEffect(()=>{
    function refresh(){
      generation.current++;
      setBranch(getActiveBranchId() || "");
      setEpoch(value=>value+1);
      setDrawer(null);
      setProduct(null);
      setOffset(0);
      setBusy(false);
      setError("");
      setNotice("");
    }

    window.addEventListener("storvex:branch-changed",refresh);
    window.addEventListener("storvex:workspace-refreshed",refresh);

    return ()=>{
      generation.current++;
      window.removeEventListener("storvex:branch-changed",refresh);
      window.removeEventListener("storvex:workspace-refreshed",refresh);
    };
  },[]);

  const list=useQuery({
    queryKey:[
      "inventory-corrections",
      branch,epoch,status,kind,term,offset,pageSize
    ],
    queryFn:()=>listInventoryCorrections(
      {status,kind,q:term,offset,pageSize},
      {branchId:branch}
    ),
    enabled:Boolean(branch),
    staleTime:0,
    gcTime:0,
    retry:false
  });

  const products=useQuery({
    queryKey:[
      "correction-product-picker",
      branch,epoch,productTerm,productCursor
    ],
    queryFn:()=>getProducts({
      q:productTerm,
      active:true,
      limit:productTerm?20:5,
      sort:"stock_low",
      ...(productCursor?{cursor:productCursor}:{})
    },{branchId:branch}),
    enabled:Boolean(
      branch && drawer?.mode==="new" && !product
    ),
    staleTime:0,
    gcTime:0,
    retry:false
  });

  const data=
    list.isError || list.isPending
      ?null:list.data;
  const rows=data?.requests || [];
  const total=Number.isSafeInteger(data?.total)?data.total:0;
  const pages=Math.ceil(total/pageSize);
  const currentPage=Math.floor(offset/pageSize)+1;
  useEffect(()=>{
    if(data && offset>0 && offset>=total){
      setOffset(Math.max(0,(Math.ceil(total/pageSize)-1)*pageSize));
    }
  },[data,offset,total,pageSize]);
  // STORVEX_C024_FINAL_INTERFACE
  const canRequest=data?.canRequest===true;
  const canRequestSellingPrice=
    data?.canRequestSellingPrice===true;
  const canApprove=data?.canApprove===true;
  const canViewCosts=data?.canViewCosts===true;

  const selected=drawer?.request;
  const pending=selected?.status==="PENDING";

  function openNew(){
    setForm(newForm());
    setProduct(null);
    setProductSearch("");
    setProductTerm("");
    setProductCursor(null);
    setError("");
    setNotice("");
    setDrawer({mode:"new"});
  }

  function openReview(request){
    setError("");
    setDecisionNote("");
    setAcquisitionCost("");
    setAcquisitionEvidence("");
    setDrawer({mode:"review",request});
  }

  function change(field,value){
    setForm(previous=>({...previous,[field]:value}));
    setError("");
  }

  function changeType(value){
    setForm(previous=>({
      ...previous,
      kind:value,
      requestedValue:"",
      evidenceReference:"",
      reason:value==="STOCK_QUANTITY"
        ?"PHYSICAL_COUNT":"PREVIOUS_ENTRY_ERROR"
    }));
  }

  function currentValue(){
    if(!product) return null;

    if(form.kind==="STOCK_QUANTITY"){
      return product.branchStockQty ??
        product.qtyOnHand ?? null;
    }

    if(form.kind==="SELLING_PRICE"){
      return product.sellPrice;
    }

    return canViewCosts?product.costPrice:null;
  }

  function refreshData(message){
    client.invalidateQueries({
      queryKey:["inventory-corrections"]
    });

    client.invalidateQueries({
      queryKey:["inventory-summary"]
    });

    client.invalidateQueries({
      queryKey:["inventory-valuation"]
    });

    client.invalidateQueries({
      queryKey:["stock-levels-panel"]
    });

    client.invalidateQueries({queryKey:["inventory-products"]});
    client.invalidateQueries({queryKey:["inventory-low-stock-preview"]});
    window.dispatchEvent(new Event("storvex:workspace-refreshed"));
    setDrawer(null);
    setNotice(message);
    setOffset(0);
  }

  async function submit(){
    if(busy || !product || !branch) return;

    const current=currentValue();

    if(!/^\d+(?:\.\d{1,6})?$/.test(form.requestedValue)){
      setError("Enter a valid corrected value.");
      return;
    }

    if(
      form.kind==="STOCK_QUANTITY" &&
      !/^\d+$/.test(form.requestedValue)
    ){
      setError("Stock quantity must be a whole number.");
      return;
    }

    if(current==null){
      setError("The current value is unavailable.");
      return;
    }

    if(Number(current)===Number(form.requestedValue)){
      setError("The corrected value must be different.");
      return;
    }

    if(!form.explanation.trim()){
      setError("Explain why this correction is needed.");
      return;
    }

    if(
      form.kind==="PURCHASE_COST" &&
      !form.evidenceReference.trim()
    ){
      setError("Provide supporting purchase-cost evidence.");
      return;
    }

    const version=generation.current;

    setBusy(true);
    setError("");

    try{
      const result=await submitInventoryCorrection({
        ...form,
        productId:product.id
      },{branchId:branch});

      if(version!==generation.current) return;

      if(result?.status!=="PENDING"){
        throw Error("The request could not be confirmed.");
      }

      refreshData("Correction submitted for owner review.");

    }catch(e){
      if(version===generation.current){
        setError(e?.message || "Unable to submit correction.");
      }
    }finally{
      if(version===generation.current) setBusy(false);
    }
  }

  const positiveCountCorrection=
    selected?.kind==="STOCK_QUANTITY" &&
    Number(selected.requestedValue)>Number(selected.beforeValue);

  async function decide(decision){
    if(busy || !pending || !canApprove || !branch) return;

    if(decision==="REJECT" && !decisionNote.trim()){
      setError("Explain why this correction is rejected.");
      return;
    }

    if(
      decision==="APPROVE" &&
      positiveCountCorrection &&
      (
        !/^\d+(?:\.\d{1,6})?$/.test(acquisitionCost) ||
        !acquisitionEvidence.trim()
      )
    ){
      setError("Enter acquisition cost and supporting evidence.");
      return;
    }

    const version=generation.current;

    setBusy(true);
    setError("");

    try{
      const result=await decideInventoryCorrection(
        selected.id,
        {
          decision,
          note:decisionNote,
          ...(decision==="APPROVE" && positiveCountCorrection
            ?{
              acquisitionUnitCost:acquisitionCost,
              evidenceReference:acquisitionEvidence
            }: {})
        },
        {branchId:branch}
      );

      if(version!==generation.current) return;

      const expected=decision==="APPROVE"?"APPLIED":"REJECTED";

      if(result?.status!==expected){
        throw Error("The correction outcome could not be confirmed.");
      }

      refreshData(
        decision==="APPROVE"
          ?"Correction approved and applied."
          :"Correction rejected."
      );

    }catch(e){
      if(version===generation.current){
        setError(e?.message || "Unable to review correction.");
      }
    }finally{
      if(version===generation.current) setBusy(false);
    }
  }

  const reasons=form.kind==="STOCK_QUANTITY"
    ?stockAdjustmentReasons("CORRECTION")
    :[
      {value:"PREVIOUS_ENTRY_ERROR",label:"Previous entry mistake"},
      {value:"OTHER",label:"Other reason"}
    ];

  return (
    <section className="svx-corrections-panel">

      <header className="svx-corrections-heading">
        <div>
          <h2>Stock corrections</h2>
          <p>Review and manage inventory correction requests.</p>
        </div>

        {canRequest && (
          <button
            type="button"
            className="svx-correction-primary"
            onClick={openNew}
          >
            <Plus size={17}/>
            New correction
          </button>
        )}
      </header>

      {notice && (
        <div className="svx-correction-notice" role="status">
          <CheckCircle2 size={18}/>
          {notice}
        </div>
      )}

      <div className="svx-correction-toolbar">
        <label className="svx-correction-search">
          <Search size={18}/>
          <input
            aria-label="Search corrections"
            placeholder="Search corrections"
            value={search}
            onChange={e=>setSearch(e.target.value)}
          />
        </label>

        <PremiumFilterSelect
          label="Correction type"
          value={kind}
          onChange={value=>{
            setKind(value);
            setOffset(0);
          }}
          options={[
            {value:"",label:"All types"},
            {value:"STOCK_QUANTITY",label:"Stock quantity"},
            {value:"SELLING_PRICE",label:"Selling price"},
            ...(canViewCosts
              ?[{value:"PURCHASE_COST",label:"Purchase cost"}]
              :[])
          ]}
        />
      </div>

      <div className="svx-correction-tabs">
        {[
          ["","All requests"],
          ["PENDING","Pending"],
          ["APPLIED","Applied"],
          ["REJECTED","Rejected"],
          ["RECORDED","History"]
        ].map(([value,label])=>(
          <button
            key={label}
            type="button"
            className={status===value?"is-active":""}
            onClick={()=>{
              setStatus(value);
              setOffset(0);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {!branch ? (
        <div className="svx-correction-empty">
          Select an active branch to view corrections.
        </div>
      ):list.isPending || search.trim()!==term?(
        <Skeleton/>
      ):list.isError?(
        <div className="svx-correction-empty" role="alert">
          <strong>Unable to load correction requests</strong>
          <button
            type="button"
            className="svx-correction-secondary"
            onClick={()=>list.refetch()}
          >
            Try again
          </button>
        </div>
      ):rows.length===0?(
        <div className="svx-correction-empty">
          <ClipboardCheck size={32}/>
          <strong>No matching correction requests</strong>
          <p>
            Submitted correction requests and their decisions
            will appear here.
          </p>
        </div>
      ):(
        <div className="svx-correction-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Correction</th>
                <th>Requested change</th>
                <th>Date &amp; time</th>
                <th>Status</th>
                <th aria-label="View details"/>
              </tr>
            </thead>

            <tbody>
              {rows.map(row=>(
                <tr key={row.id}
          data-correction-row=""
          onClick={()=>openReview(row)}
        >
                  <td>
          <div className="svx-correction-unified-product">
            <UnifiedCorrectionPhoto record={row} />
            <div className="svx-correction-unified-copy">
              <strong>{row.productName}</strong>
              <small>
                {[row.category,row.brand]
                  .filter(Boolean).join(" / ")}
              </small>
            </div>
          </div>
        </td>
                  <td>
                    <strong>{TYPES[row.kind]}</strong>
                    <small>{row.requestedBy}</small>
                  </td>
                  <td data-correction-change="">
          <UnifiedCorrectionChange
            record={row}
            compact
          />
        </td>
                  <td className="svx-correction-timestamp">
                    <CorrectionTimestamp value={row.createdAt}/>
                  </td>
                  <td><Badge status={row.status}/></td>
                  <td>
                    <button
                      type="button"
                      className="svx-correction-icon"
                      aria-label={`View correction for ${row.productName}`}
                      onClick={event=>{
          event.stopPropagation();
          (()=>openReview(row))(event);
        }}
                    >
                      <ChevronRight size={19}/>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && total>0 && (
        <div className="svx-correction-pagination svx-c03-pagination">
          <span>Showing {offset+1}–{Math.min(offset+rows.length,total)} of {total} {total===1?"correction":"corrections"}</span>
          {pages>1 && <nav aria-label="Correction pages">
            <button type="button" aria-label="Previous page" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-pageSize))}><ChevronRight size={17} style={{transform:"rotate(180deg)"}}/></button>
            {pageSize===5?<span>Page {currentPage} of {pages}</span>:Array.from(new Set([1,currentPage-1,currentPage,currentPage+1,pages].filter(n=>n>=1&&n<=pages))).sort((a,b)=>a-b).map((n,i,all)=>(<span key={n} className="svx-c03-page-item">{i>0&&n-all[i-1]>1&&<span aria-hidden="true">…</span>}<button type="button" aria-label={`Page ${n}`} aria-current={n===currentPage?"page":undefined} onClick={()=>setOffset((n-1)*pageSize)}>{n}</button></span>))}
            <button type="button" aria-label="Next page" disabled={data.nextOffset==null} onClick={()=>setOffset(data.nextOffset)}><ChevronRight size={17}/></button>
          </nav>}
        </div>
      )}

      {drawer?.mode==="new" && (
        <Drawer
          title="New correction"
          subtitle="Submit a correction for review."
          busy={busy}
          onClose={()=>setDrawer(null)}
          footer={product?(
            <button
              type="button"
              className="svx-correction-primary"
              onClick={submit}
              disabled={busy}
            >
              {busy?"Submitting…":"Submit correction"}
            </button>
          ):null}
        >

          {!product?(
            <>
              <label className="svx-correction-search">
                <Search size={18}/>
                <input
                  placeholder="Search products"
                  aria-label="Search products"
                  value={productSearch}
                  onChange={e=>setProductSearch(e.target.value)}
                />
              </label>

              <div className="svx-correction-picker-heading">
                <strong>Select product</strong>
                {!productTerm && <small>Lowest stock first</small>}
              </div>

              {products.isPending ||
                productSearch.trim()!==productTerm?(
                <Skeleton/>
              ):products.isError?(
                <div role="alert">
                  Unable to load products.
                  <button type="button" onClick={()=>products.refetch()}>
                    Try again
                  </button>
                </div>
              ):(
                <>
                  <div className="svx-correction-picker">
                    {(products.data?.products || []).map(item=>(
                      <button
                        type="button"
                        key={item.id}
                        onClick={()=>setProduct(item)}
                      >
                        <ProductIdentity product={item}/>
                        <span className="svx-correction-badge is-applied">
                          {format(item.effectiveStockQty,"STOCK_QUANTITY")} in stock
                        </span>
                      </button>
                    ))}
                  </div>

                  {!products.data?.products?.length && (
                    <p>No matching products.</p>
                  )}

                  {productTerm && products.data?.nextCursor && (
                    <button
                      type="button"
                      className="svx-correction-secondary"
                      onClick={()=>setProductCursor(products.data.nextCursor)}
                    >
                      More results
                    </button>
                  )}
                </>
              )}
            </>
          ):(
            <>
              <button
                type="button"
                className="svx-correction-back"
                onClick={()=>{
                  setProduct(null);
                  setForm(newForm());
                  setError("");
                }}
                disabled={busy}
              >
                <ArrowLeft size={16}/> Change product
              </button>

              <div className="svx-correction-selected">
                <ProductIdentity product={product}/>
              </div>

              <label>
                Correction type
                <PremiumFilterSelect
                  label="Correction type"
                  value={form.kind}
                  onChange={value=>{
                    if(!busy) changeType(value);
                  }}
                  options={[
                    {value:"STOCK_QUANTITY",label:"Stock quantity"},
                    ...(canRequestSellingPrice
                      ?[{value:"SELLING_PRICE",label:"Selling price"}]
                      :[]),
                    ...(canViewCosts
                      ?[{value:"PURCHASE_COST",label:"Purchase cost"}]
                      :[])
                  ]}
                />
              </label>

              <div className="svx-correction-comparison">
                <div>
                  <small>Current value</small>
                  <strong>{format(currentValue(),form.kind)}</strong>
                </div>
                <label>
                  Corrected value
                  <input
                    inputMode={form.kind==="STOCK_QUANTITY"?"numeric":"decimal"}
                    value={form.requestedValue}
                    placeholder="Enter value"
                    onChange={e=>change("requestedValue",e.target.value)}
                    disabled={busy}
                  />
                </label>
              </div>

              <label>
                Reason
                <PremiumFilterSelect
                  label="Reason"
                  value={form.reason}
                  onChange={value=>{
                    if(!busy) change("reason",value);
                  }}
                  options={reasons}
                />
              </label>

              <label>
                Supporting explanation
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={form.explanation}
                  placeholder="Explain why this correction is necessary."
                  onChange={e=>change("explanation",e.target.value)}
                  disabled={busy}
                />
              </label>

              {form.kind==="PURCHASE_COST" && (
                <>
                  <label>
                    Supporting evidence
                    <input
                      value={form.evidenceReference}
                      maxLength={250}
                      placeholder="Invoice or document reference"
                      onChange={e=>change("evidenceReference",e.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <p className="svx-correction-help">
                    This changes the reference purchase cost,
                    not existing historical inventory balances.
                  </p>
                </>
              )}

              <p className="svx-correction-help">
                Inventory will remain unchanged until the correction is approved.
              </p>
            </>
          )}

          {error && <p role="alert" className="svx-correction-error">{error}</p>}

        </Drawer>
      )}

      {drawer?.mode==="review" && selected && (
        <Drawer
          title="Correction details"
          review
          busy={busy}
          onClose={()=>setDrawer(null)}
          footer={pending && canApprove?(
            <>
              <button
                type="button"
                className="svx-correction-reject"
                onClick={()=>decide("REJECT")}
                disabled={busy}
              >
                Reject
              </button>

              <button
                type="button"
                className="svx-correction-primary"
                onClick={()=>decide("APPROVE")}
                disabled={busy}
              >
                {busy?"Processing…":"Approve"}
              </button>
            </>
          ):null}
        >




          <UnifiedCorrectionSummary record={selected} />
          <h3 className="svx-correction-information-title">
            Correction information
          </h3>
        <dl className="svx-correction-details" data-correction-information="">

            <dt>{selected.legacyRecord?"Recorded by":"Requested by"}</dt>
            <dd>{selected.requestedBy || "—"}</dd>

            <dt>{selected.legacyRecord?"Recorded on":"Requested on"}</dt>
            <dd>{formatDateTime(selected.createdAt)}</dd>

            <dt>Reason</dt>
            <dd>{stockAdjustmentReasons("CORRECTION").find(item=>item.value===selected.reason)?.label || (selected.reason?selected.reason.toLowerCase().replaceAll("_"," ").replace(/^./,c=>c.toUpperCase()):"—")}</dd>

            <dt>Explanation</dt>
            <dd>{selected.explanation || "—"}</dd>

            {canViewCosts && selected.evidenceReference && (
              <>
                <dt>Evidence reference</dt>
                <dd>{selected.evidenceReference}</dd>
              </>
            )}

            {selected.decidedBy && (
              <>
                <dt>Reviewed by</dt>
                <dd>{selected.decidedBy}</dd>
                <dt>Decision date</dt>
                <dd>{formatDateTime(selected.decidedAt)}</dd>
              </>
            )}

            {selected.decisionNote && (
              <>
                <dt>Decision note</dt>
                <dd>{selected.decisionNote}</dd>
              </>
            )}
          </dl>

          {pending && canApprove && (
            <>
              {positiveCountCorrection && (
                <>
                  <label>
                    Acquisition unit cost (RWF)
                    <input
                      inputMode="decimal"
                      value={acquisitionCost}
                      onChange={e=>setAcquisitionCost(e.target.value)}
                      placeholder="Enter verified unit cost"
                      disabled={busy}
                    />
                  </label>
                  <label>
                    Supporting evidence
                    <input
                      value={acquisitionEvidence}
                      onChange={e=>setAcquisitionEvidence(e.target.value)}
                      placeholder="Invoice or document reference"
                      maxLength={250}
                      disabled={busy}
                    />
                  </label>
                </>
              )}

              <label>
                Decision note
                <textarea
                  rows={3}
                  maxLength={2000}
                  placeholder="Required when rejecting a request"
                  value={decisionNote}
                  onChange={e=>setDecisionNote(e.target.value)}
                  disabled={busy}
                />
              </label>

              <p className="svx-correction-help">
                Approval applies this correction immediately.
                Rejection leaves inventory unchanged.
              </p>
            </>
          )}

          {error && <p role="alert" className="svx-correction-error">{error}</p>}

        </Drawer>
      )}

    </section>
  );
}


function UnifiedCorrectionPhoto({record,large=false}){

  const id=String(
    record?.productId || record?.product?.id || ""
  ).trim();

  const branch=unifiedActiveBranch() || "default";

  const inlineUrl=unifiedImageUrl(
    unifiedInventoryImages(record?.product || record)[0]
  );

  const [failed,setFailed]=useUnifiedImageState("");

  const query=useUnifiedImageQuery({

    queryKey:[
      "correction-unified-image",
      branch,
      id
    ],

    queryFn:()=>unifiedProductDetails(id,{
      branchId:branch==="default"?undefined:branch
    }),

    enabled:Boolean(
      id && (!inlineUrl || failed===inlineUrl)
    ),

    staleTime:5*60_000,
    retry:false,
    refetchOnWindowFocus:false

  });

  const product=
    query.data?.product ||
    query.data?.data?.product ||
    query.data?.data ||
    query.data;

  const detailUrl=unifiedImageUrl(
    unifiedInventoryImages(product)[0]
  );

  const url=
    inlineUrl && inlineUrl!==failed
      ?inlineUrl
      :detailUrl;

  const available=Boolean(url && url!==failed);

  return (
    <span className={
      "svx-correction-unified-photo"+
      (large?" is-large":"")+
      (available?"":" is-fallback")+
      (query.isFetching&&!available?" is-loading":"")
    }>
      {available?(
        <img
          src={url}
          alt=""
          loading="lazy"
          onError={()=>setFailed(url)}
        />
      ):query.isFetching?null:(
        <UnifiedImageFallback size={large?28:20}/>
      )}
    </span>
  );
}

// Keep exact decimal values without floating-point
// rounding of financial correction amounts.

function unifiedCorrectionValue(value,kind){

  if(value===null || value===undefined || value===""){
    return "—";
  }

  const match=String(value).match(/^(-?)(\d+)(?:\.(\d+))?$/);

  if(!match) return "—";

  const integer=match[2].replace(
    /\B(?=(\d{3})+(?!\d))/g,","
  );

  const fraction=(match[3]||"").replace(/0+$/,"");

  return (
    (kind==="STOCK_QUANTITY"?"":"RWF ")+
    match[1]+integer+
    (fraction?"."+fraction:"")
  );
}

function unifiedCorrectionDifference(record){

  function scaled(value){
    const match=String(value).match(
      /^(-?)(\d+)(?:\.(\d{1,6}))?$/
    );

    if(!match) return null;

    const amount=
      BigInt(match[2])*1000000n+
      BigInt((match[3]||"").padEnd(6,"0"));

    return match[1]? -amount:amount;
  }

  const before=scaled(record.beforeValue);
  const after=scaled(record.requestedValue);

  if(before===null || after===null) return null;

  const delta=after-before;
  const absolute=delta<0n?-delta:delta;

  const decimal=
    String(absolute/1000000n)+"."+
    String(absolute%1000000n).padStart(6,"0");

  const formatted=unifiedCorrectionValue(
    decimal,record.kind
  );

  return {
    text:
      (delta>0n?"+":delta<0n?"−":"")+
      formatted+
      (
        record.kind==="STOCK_QUANTITY"
          ?absolute===1000000n?" unit":" units"
          :""
      ),
    direction:delta>0n?"increase":delta<0n?"decrease":"neutral"
  };
}

function UnifiedCorrectionChange({record,compact=false}){

  const before=unifiedCorrectionValue(
    record.beforeValue,record.kind
  );

  const after=unifiedCorrectionValue(
    record.requestedValue,record.kind
  );

  if(compact){

    return (
      <div className="svx-correction-inline-change">
        <span>{before}</span>
        <UnifiedChangeArrow size={14}/>
        <strong>{after}</strong>
      </div>
    );
  }

  const applied=
    record.status==="APPLIED" ||
    record.status==="RECORDED";

  const difference=unifiedCorrectionDifference(record);

  return (
    <div className="svx-c024-value-panel">

      <div className="svx-c024-value-grid">

        <div>
          <small>{record.kind==="STOCK_QUANTITY"?"Previous stock":"Previous value"}</small>
          <strong>{before}</strong>
        </div>

        <UnifiedChangeArrow size={21}/>

        <div>
          <small>
            {applied?(record.kind==="STOCK_QUANTITY"?"Corrected stock":"Corrected value"):(record.kind==="STOCK_QUANTITY"?"Requested stock":"Requested value")}
          </small>
          <strong>{after}</strong>
        </div>

      </div>

      {difference && (
        <div className="svx-c024-value-difference">
          <span>
            {applied?"Difference":"Requested difference"}
          </span>
          <strong className={"is-"+difference.direction}>
            {difference.text}
          </strong>
        </div>
      )}

    </div>
  );
}

function UnifiedCorrectionSummary({record}){

  if(!record) return null;

  const labels={
    STOCK_QUANTITY:"Stock quantity",
    SELLING_PRICE:"Selling price",
    PURCHASE_COST:"Purchase cost"
  };

  const statuses={
    PENDING:"Pending",
    APPLIED:"Applied",
    REJECTED:"Rejected",
    RECORDED:"Recorded"
  };

  return (
    <section className="svx-correction-unified-summary">

      <div className="svx-correction-details-product">

        <UnifiedCorrectionPhoto record={record} large/>

        <div className="svx-correction-unified-copy">
          <strong>{record.productName}</strong>
          <small>
            {[record.category,record.brand]
              .filter(Boolean).join(" / ")}
          </small>
          <span>
            {labels[record.kind]||"Correction"}
          </span>
        </div>

        <span className={
          "svx-correction-unified-status is-"+
          String(record.status||"").toLowerCase()
        }>
          {statuses[record.status]||"—"}
        </span>

      </div>

      <UnifiedCorrectionChange record={record}/>

      {record.legacyRecord && (
        <div className="svx-correction-history-notice">
          <UnifiedHistoryIcon size={19}/>
          <div>
            <strong>Historical correction</strong>
            <p>
              Recorded before the approval workflow.
              No approval record is available.
            </p>
          </div>
        </div>
      )}

    </section>
  );
}


/* STORVEX_C024_CORRECTION_TIMESTAMP */

function CorrectionTimestamp({value}) {
  const {formatDate,formatTime}=useTenantDateTime();
  const date=value?new Date(value):null;

  if(!date || Number.isNaN(date.getTime())){
    return <span>—</span>;
  }

  const dateLabel=formatDate(date);
  const timeLabel=formatTime(date);

  return (
    <time dateTime={date.toISOString()}>
      <strong>{dateLabel}</strong>
      <small>{timeLabel}</small>
    </time>
  );
}
