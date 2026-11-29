import { establishOpeningBalance } from "../../services/inventoryApi";
import { validCost, validEvidence } from "./InventoryCostFields";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, ChevronRight, ChevronDown, Check, X, LockKeyhole } from "lucide-react";
import inventoryApi from "../../services/inventoryApi";

const money = value =>
  value != null && Number.isFinite(Number(value))
    ? "RWF " + new Intl.NumberFormat("en-RW", {
        maximumFractionDigits: 0,
      }).format(Number(value))
    : "Not available";

// STORVEX_S03D_FINAL
function FacetPicker({label, value, onChange, items, loading, failed}) {
  const [open,setOpen] = useState(false);
  const [q,setQ] = useState("");
  const root = useRef(null);
  const trigger = useRef(null);
  const searchRef = useRef(null);
  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const dismiss = e => { if (!root.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("pointerdown",dismiss);
    return () => document.removeEventListener("pointerdown",dismiss);
  },[open]);
  const all = `All ${label === "Category" ? "categories" : "brands"}`;
  const options = ["",...items.filter(v => v.toLowerCase().includes(q.toLowerCase()))];
  return <div ref={root} className="svx-value-facet" onKeyDown={e => {
    if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <label>{label}</label>
    <button ref={trigger} type="button" className="svx-value-facet-trigger" aria-label={`${label}: ${value || all}`} aria-expanded={open} onClick={() => {setQ("");setOpen(v=>!v);}}>
      <span>{value || all}</span><ChevronDown size={15}/>
    </button>
    {open && <div className="svx-value-facet-menu">
      <input ref={searchRef} aria-label={`Search ${label.toLowerCase()}`} placeholder="Search..." value={q} onChange={e=>setQ(e.target.value)}/>
      {loading ? <div className="svx-value-skeleton"/> : failed ? <p>Options unavailable.</p> : options.map(v => <button type="button" key={v} aria-pressed={value===v} onClick={()=>{onChange(v);setOpen(false);trigger.current?.focus();}}><span>{v || all}</span>{value===v && <Check size={15}/>}</button>)}
      {!loading && !failed && q && options.length===1 && <p>No matches.</p>}
    </div>}
  </div>;
}

export default function InventoryValueDrawer({ branchId, onClose }) {
  const dialog = useRef(null);
  const timer = useRef(null);
  const closing = useRef(false);

  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [product, setProduct] = useState(null);
  const [openingCost, setOpeningCost] = useState("");
  const [openingEvidence, setOpeningEvidence] = useState("");
  const [openingSaving, setOpeningSaving] = useState(false);
  const [openingError, setOpeningError] = useState("");

  useEffect(() => {
    setOpeningCost("");
    setOpeningEvidence("");
    setOpeningError("");
  }, [product?.id, branchId]);
  const [category, setCategory] = useState("");
  const [brand, setBrand] = useState("");

  const options = {
    branchId: branchId === "default" ? undefined : branchId,
  };

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(search.trim()), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const el = dialog.current;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;

    el.showModal();
    document.body.style.overflow = "hidden";

    return () => {
      window.clearTimeout(timer.current);
      if (el.open) el.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({preventScroll: true});
    };
  }, []);

  function close() {
    if (closing.current) return;
    closing.current = true;
    dialog.current.classList.add("is-closing");
    timer.current = window.setTimeout(
      onClose,
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? 0 : 280
    );
  }

  const filters = {
    ...(product ? {productId: product.id} : {}),
    ...(category.trim() ? {category: category.trim()} : {}),
    ...(brand.trim() ? {brand: brand.trim()} : {}),
  };

  const valuation = useQuery({
    queryKey: ["inventory-valuation", branchId, filters],
    queryFn: () => inventoryApi.getInventorySummary(filters, options),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const results = useQuery({
    queryKey: ["inventory-valuation-search", branchId, debounced],
    queryFn: () => inventoryApi.getProducts(
      {q: debounced, limit: 5}, options
    ),
    enabled: !product && debounced.length >= 1,
    gcTime: 0,
    retry: false,
  });

  const facets = useQuery({
    queryKey: ["inventory-valuation", branchId, {}],
    queryFn: () => inventoryApi.getInventorySummary({}, options),
    staleTime: 0, gcTime: 0, retry: false,
  });
  const facetData = !facets.isError && facets.data?.canViewCosts === true ? facets.data?.valuationOptions : null;
  const authorized = valuation.data?.canViewCosts === true;
  const summary = authorized && !valuation.isError
    ? valuation.data?.summary : null;

  const historical =
    summary?.costAvailability?.source ===
      "HISTORICAL_INVENTORY_BALANCE";

  const costComplete =
    summary?.costAvailability?.complete === true;

  const openingQuantity = summary?.totalStockUnits;

  const canEstablishOpening =
    authorized &&
    historical &&
    !costComplete &&
    !valuation.isFetching &&
    !valuation.isError &&
    Boolean(product?.id) &&
    valuation.data?.branchScope?.mode === "SINGLE_BRANCH" &&
    Number.isSafeInteger(openingQuantity) &&
    openingQuantity > 0 &&
    summary?.costAvailability?.unknownStockUnits === openingQuantity &&
    summary?.costAvailability?.inconsistentProducts === 0;

  async function submitOpeningBalance() {
    if (!canEstablishOpening || openingSaving) return;

    if (!validCost(openingCost) || !validEvidence(openingEvidence)) {
      setOpeningError("Enter the unit cost and supporting evidence.");
      return;
    }

    setOpeningSaving(true);
    setOpeningError("");

    try {
      await establishOpeningBalance(product.id, {
        unitCost: openingCost.trim(),
        evidenceReference: openingEvidence.trim(),
        expectedQuantity: openingQuantity,
      }, options);

      setOpeningCost("");
      setOpeningEvidence("");

      await valuation.refetch();
      await facets.refetch();

    } catch (error) {
      setOpeningError(error?.message || "Opening value could not be established.");
    } finally {
      setOpeningSaving(false);
    }
  }

  const cost = summary?.stockCostValue;
  const sales = summary?.stockSellValue;
  const profit = cost != null && sales != null &&
    Number.isFinite(Number(cost)) &&
    Number.isFinite(Number(sales))
      ? Number(sales) - Number(cost) : null;

  const products = Array.isArray(results.data?.products)
    ? results.data.products.slice(0, 5) : [];

  const financialRows = [
    ["Inventory cost value", cost],
    ["Potential sales value", sales],
    ["Potential gross profit", profit],
  ];

  return (
    <dialog ref={dialog}
      className="svx-movement-details svx-inventory-value-drawer"
      aria-labelledby="svx-inventory-value-title"
      onCancel={event => {event.preventDefault(); close();}}
      onClick={event => {
        if (event.target !== dialog.current) return;
        const r = dialog.current.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right ||
            event.clientY < r.top || event.clientY > r.bottom) close();
      }}>
      <header>
        <div>
          <h2 id="svx-inventory-value-title">Inventory value</h2>
          <p>Understand the financial value of your stock.</p>
        </div>
        <button type="button" aria-label="Close" onClick={close}>
          <X size={19}/>
        </button>
      </header>

      <div className="svx-movement-details-body">
        <div className="svx-value-filter">
          <label htmlFor="svx-value-search">Product</label>

          {product ? (
            <div className="svx-value-selected">
              <strong>{product.name}</strong>
              <button type="button"
                onClick={() => {setProduct(null); setSearch("");}}>
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="svx-value-search">
                <Search size={17}/>
                <input id="svx-value-search"
                  value={search}
                  placeholder="Search products"
                  onChange={e => setSearch(e.target.value)}/>
              </div>
              {!search.trim() ? <p>All products</p> : null}

              {search.trim() && (search.trim() !== debounced ||
                results.isFetching) ? (
                <div aria-label="Loading products">
                  {[1,2,3,4,5].map(n =>
                    <div key={n} className="svx-value-skeleton"/>
                  )}
                </div>
              ) : search.trim() ? (
                results.isError ? <p role="alert">Unable to load products.</p> :
                products.length ? (
                  <div className="svx-value-results">
                    {products.map(item => (
                      <button key={item.id} type="button"
                        onClick={() => {
                          setProduct({id:item.id,name:item.name});
                          setSearch("");
                          setCategory("");
                          setBrand("");
                        }}>
                        <span>{item.name}</span>
                        <ChevronRight size={16}/>
                      </button>
                    ))}
                  </div>
                ) : <p>No matching products.</p>
              ) : null}
            </>
          )}

          {!product ? (
            <div className="svx-value-secondary-filters">
              <FacetPicker label="Category" value={category} onChange={setCategory} items={facetData?.categories || []} loading={facets.isFetching} failed={facets.isError || !facetData}/>
              <FacetPicker label="Brand" value={brand} onChange={setBrand} items={facetData?.brands || []} loading={facets.isFetching} failed={facets.isError || !facetData}/>
            </div>
          ) : null}

          {(product || category || brand || search) ? (
            <button type="button" className="svx-value-reset"
              onClick={() => {
                setProduct(null); setSearch("");
                setCategory(""); setBrand("");
              }}>
              Show all products
            </button>
          ) : null}
        </div>

        {valuation.isFetching ? (
          <div aria-label="Loading inventory value">
            {[1,2,3].map(n =>
              <div key={n} className="svx-value-skeleton"/>
            )}
          </div>
        ) : valuation.isError || !authorized ? (
          <p role="alert">Inventory value is unavailable.</p>
        ) : (
          <>
            <div className="svx-value-financials">
              {financialRows.map(([label,value],index) => (
                <div key={label} className={index===0?"is-primary":""}>
                  <small>{label}</small>
                  <strong className={index===2
                    ? value == null ? "" :
                      value < 0 ? "is-danger" : "is-success"
                    : ""}>{money(value)}</strong>
                </div>
              ))}
            </div>
            <dl>
              <div>
                <dt>Units in stock</dt>
                <dd>{summary?.totalStockUnits ?? "—"}</dd>
              </div>
              <div>
                <dt>Matching products</dt>
                <dd>{summary?.totalActiveProducts ?? "—"}</dd>
              </div>
            </dl>
          </>
        )}

        {canEstablishOpening && (
          <section className="svx-cost-fields">
            <strong>Establish opening value</strong>
            <small>
              {openingQuantity} units in stock. This does not change stock quantities.
            </small>
            <label>
              <span>Opening unit cost</span>
              <input
                inputMode="decimal"
                value={openingCost}
                onChange={e => setOpeningCost(e.target.value)}
                disabled={openingSaving}
              />
            </label>
            <label>
              <span>Supporting evidence</span>
              <input
                value={openingEvidence}
                maxLength={250}
                onChange={e => setOpeningEvidence(e.target.value)}
                placeholder="Invoice or valuation reference"
                disabled={openingSaving}
              />
            </label>
            {openingError && <p role="alert">{openingError}</p>}
            <button
              type="button"
              disabled={openingSaving ||
                !validCost(openingCost) ||
                !validEvidence(openingEvidence)}
              onClick={submitOpeningBalance}
            >
              {openingSaving ? "Saving…" : "Establish opening value"}
            </button>
          </section>
        )}

        <p className="svx-value-disclaimer">
          {historical
            ? costComplete
              ? "Inventory cost is based on recorded historical balances."
              : "Some inventory is missing historical cost evidence."
            : "Estimated using current purchase costs and selling prices."}
          {" "}Potential gross profit is not realized profit.
        </p>
        <p className="svx-value-private">
          <LockKeyhole size={13}/> Owner only
        </p>
      </div>
      <footer>
        <button type="button" onClick={close}>Close</button>
      </footer>
    </dialog>
  );
}
