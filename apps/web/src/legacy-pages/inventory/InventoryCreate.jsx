/* STORVEX_P05_IMAGE_READINESS_SIMPLE_20261120 */
/* STORVEX_P05_THREE_REFINEMENTS_20261120 */
/* STORVEX_P05_APPROVED_ONLINE_WORKSPACE_20261120 */
/* STORVEX_P05_ONLINE_PREMIUM_20261120 */
import {
  useInventoryCostAccess,
  validCost,
  validEvidence,
} from "./InventoryCostFields";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  ArrowLeft,
  BadgeCheck,
  Barcode,
  CheckCircle2,
  ClipboardList,
  ImagePlus,
  Layers3,
  PackagePlus,
  Save,
  Smartphone,
  Store,
  Tags,
} from "lucide-react";

import AsyncButton from "../../components/ui/AsyncButton";
import useTenantMoney from "../../hooks/useTenantMoney";
import { createProduct, getProductCategories, uploadProductImage, updateProductListingDraft } from "../../services/inventoryApi";
import { getMarketplaceCatalogue } from "../../services/marketplaceApi";
import { useAuthRole } from "../../auth/useAuthRole";
import { handleSubscriptionBlockedError } from "../../utils/subscriptionError";
import {
  getBusinessProductConfig,
  getProductCategoryFields,
  getProductSubcategoryOptions,
  normalizeBusinessCategory,
} from "../../utils/productFormConfig";
import "./InventoryCreate.css";
import "./StorvexOnlineVisualParity.css"; // STORVEX_P05_VISUAL_PARITY_20261120
import ProductCategoryPicker from "./ProductCategoryPicker";
import MarketplaceTaxonomyPicker from "./MarketplaceTaxonomyPicker"; // STORVEX_P05_MARKETPLACE_PREMIUM_TAXONOMY_V1
import ProductImagePicker from "./ProductImagePicker";

const WORKSPACE_CACHE_KEY = "storvex_me_cache_v2";

function cx(...items) {
  return items.filter(Boolean).join(" ");
}

function cleanString(value) {
  const s = String(value || "").trim();
  return s || "";
}

function skuToken(value) {
  return cleanString(value)
    .toUpperCase()
    .replace(/['"]/g, "")
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function makeSku({ brand, category, name }) {
  const parts = [
    skuToken(brand).slice(0, 8),
    skuToken(category).slice(0, 8),
    skuToken(name).slice(0, 16),
  ].filter(Boolean);

  return parts.join("-").replace(/-+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

function isOtherCategory(value) {
  return cleanString(value).toLowerCase() === "other";
}

function parseNumber(value) {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatPlain(value) {
  const n = Number(value || 0);

  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(Number.isFinite(n) ? Math.round(n) : 0);
}

function activeBranchNameFromStorage() {
  const name = cleanString(localStorage.getItem("activeBranchName"));
  const code = cleanString(localStorage.getItem("activeBranchCode"));

  /*
    Product creation should show the branch name only.
    The branch code/main label is useful internally, but it makes the create screen noisy.
  */
  if (name) return name;
  if (code) return code;

  return "Current branch";
}

function readCachedWorkspace() {
  try {
    const session = sessionStorage.getItem(WORKSPACE_CACHE_KEY);
    if (session) return JSON.parse(session);
  } catch {}

  try {
    const local = localStorage.getItem(WORKSPACE_CACHE_KEY);
    if (local) return JSON.parse(local);
  } catch {}

  return null;
}

function businessCategoryFromWorkspace(workspace) {
  const tenant = workspace?.tenant || workspace?.business || workspace?.store || {};
  return normalizeBusinessCategory(
    tenant?.businessCategory ||
      tenant?.shopType ||
      tenant?.category ||
      tenant?.businessType ||
      workspace?.businessCategory ||
      workspace?.shopType ||
      workspace?.category,
  );
}

function Field({ label, required = false, help, children, wide = false }) {
  return (
    <label className={cx("svx-product-field", wide && "is-wide")}>
      <span className="svx-product-field-label">
        {label}
        {required ? <strong>*</strong> : null}
      </span>
      {children}
      {help ? <span className="svx-product-field-help">{help}</span> : null}
    </label>
  );
}

function SectionHeader({ icon: Icon, title, text }) {
  return (
    <div className="svx-product-section-head">
      <span className="svx-product-section-icon" aria-hidden="true">
        <Icon size={20} strokeWidth={2.2} />
      </span>

      <div>
        <div className="svx-product-section-title-row">
          <h2>{title}</h2>
        </div>
        <p>{text}</p>
      </div>
    </div>
  );
}

function SummaryRow({ label, value, tone }) {
  return (
    <div className={cx("svx-product-summary-row", tone && `is-${tone}`)}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export default function InventoryCreate() {
  const { currencyCode, formatMoney } = useTenantMoney();
  const isMarketplaceOwner = useAuthRole() === "OWNER"; // STORVEX_P05_ONLINE_DRAFT_V1
  const navigate = useNavigate();
  const costAccess = useInventoryCostAccess();
  const [openingEvidence, setOpeningEvidence] = useState("");
  const [workspace, setWorkspace] = useState(() => readCachedWorkspace());
  const [branchLabel] = useState(() => activeBranchNameFromStorage());
  const [saving, setSaving] = useState(false);
  const [activeProductTab, setActiveProductTab] = useState("inventory"); // STORVEX_P05_TWO_TABS_STEP1
  const [listing, setListing] = useState({title:"", description:"", price:"", category:"", subcategory:"", leafCategory:""});
  const [catalogue, setCatalogue] = useState([]);
  const [catalogueError, setCatalogueError] = useState("");
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  // STORVEX_P05_SECTION7_REVIEW_SAVE_V1
  const submittingRef = useRef(false);
  // STORVEX_P05_PRODUCT_IMAGES_V1
  const [productImages, setProductImages] = useState([]);
  const [savedCategories, setSavedCategories] = useState([]); // STORVEX_P05_TENANT_CATEGORY_REUSE_V1
  const [trackSerial, setTrackSerial] = useState(false);
  const [form, setForm] = useState({
    name: "",
    sku: "",
    barcode: "",
    serial: "",
    brand: "",
    notes: "",
    category: "",
    customCategory: "",
    subcategory: "",
    subcategoryOther: "",
    costPrice: "",
    sellPrice: "",
    stockQty: "",
    minStockLevel: "",
    categoryAttributes: {},
  });

  useEffect(() => {
    function refreshWorkspaceFromCache() {
      const nextWorkspace = readCachedWorkspace();

      if (nextWorkspace) {
        setWorkspace(nextWorkspace);
      }
    }

    function handleStorage(event) {
      if (
        event.key === WORKSPACE_CACHE_KEY ||
        event.key === "storvex_active_branch_id"
      ) {
        refreshWorkspaceFromCache();
      }
    }

    refreshWorkspaceFromCache();

    window.addEventListener(
      "storvex:workspace-refreshed",
      refreshWorkspaceFromCache,
    );
    window.addEventListener(
      "storage",
      handleStorage,
    );

    return () => {
      window.removeEventListener(
        "storvex:workspace-refreshed",
        refreshWorkspaceFromCache,
      );
      window.removeEventListener(
        "storage",
        handleStorage,
      );
    };
  }, []);

  // STORVEX_P05_TENANT_CATEGORY_REUSE_V1
  useEffect(() => {
    let current = true;
    getProductCategories()
      .then((response) => {
        if (!current) return;
        const values = Array.isArray(response?.categories) ? response.categories : [];
        setSavedCategories(values.filter((value) => typeof value === "string"));
      })
      .catch(() => {
        if (current) setSavedCategories([]);
      });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (activeProductTab !== "online") return;
    let live = true;
    setCatalogueLoading(true);
    getMarketplaceCatalogue().then(data => {
      if (!live) return;
      if (!Array.isArray(data?.categories)) throw new Error("Marketplace category list unavailable");
      setCatalogue(data.categories);
      setCatalogueError("");
    }).catch(() => { if (live) setCatalogueError("Could not load Marketplace categories"); })
      .finally(() => { if (live) setCatalogueLoading(false); });
    return () => { live = false; };
  }, [activeProductTab]);
  const businessCategory = businessCategoryFromWorkspace(workspace);
  const meta = getBusinessProductConfig(businessCategory);
  const listingCategorySlug = ({ELECTRONICS:"electronics",HARDWARE:"hardware",HOME_KITCHEN:"home-and-kitchen",LIGHTING:"lighting",SPARE_PARTS:"spare-parts"})[businessCategory] || "";
  const nodeId = node => String(node?.slug || node?.key || node?.label || "");
  const departments = catalogue.filter(node => businessCategory && String(node?.key || "").toUpperCase() === businessCategory); // STORVEX_P05_ONBOARDING_CATEGORY_LOCK_V1
  const departmentValue = departments.length === 1 ? nodeId(departments[0]) : "";
  const department = departments.find(node => nodeId(node) === departmentValue);
  const subs = Array.isArray(department?.children) ? department.children : [];
  const sub = subs.find(node => nodeId(node) === listing.subcategory);
  const leaves = Array.isArray(sub?.children) ? sub.children : [];
  const changeListing = (name,value) => setListing(old => ({...old,[name]:value,
    ...(name === "category" ? {subcategory:"",leafCategory:""} : {}),
    ...(name === "subcategory" ? {leafCategory:""} : {})}));
  const trackingCopy = meta.tracking;
  const productCategoryOptions = useMemo(() => {
    const seen = new Set();
    const values = [];
    for (const raw of [...meta.categories, ...savedCategories]) {
      const value = typeof raw === "string" ? raw.trim() : "";
      const key = value.replace(/\s+/g, " ").toLocaleLowerCase("en");
      if (!key || key === "other" || seen.has(key)) continue;
      seen.add(key);
      values.push(value);
    }
    return [...values, "Other"];
  }, [meta.categories, savedCategories]);
  const selectedCategory = isOtherCategory(form.category)
    ? cleanString(form.customCategory)
    : cleanString(form.category);
  const displayCategory = selectedCategory || form.category || meta.label;
  // STORVEX_P05_SKU_DESCRIPTION_ACCEPTANCE_V1
  // Show a suggested SKU only after a product name exists.
  const generatedSku = cleanString(form.name) ? makeSku({
    brand: form.brand,
    category: selectedCategory || meta.label,
    name: form.name,
  }) : "";
  const subcategoryOptions =
    getProductSubcategoryOptions(
      businessCategory,
      selectedCategory || form.category,
    );

  const attributeFields = useMemo(
    () =>
      getProductCategoryFields(
        businessCategory,
        selectedCategory || form.category,
      ),
    [
      businessCategory,
      selectedCategory,
      form.category,
    ],
  );

  const costPrice = parseNumber(form.costPrice);
  const sellPrice = parseNumber(form.sellPrice);
  const stockQty = parseNumber(form.stockQty);
  const minStockLevel = parseNumber(form.minStockLevel);


  function setField(name, value) {
    setForm((current) => ({
      ...current,
      [name]: value,
    }));
  }

  function setAttribute(name, value) {
    setForm((current) => ({
      ...current,
      categoryAttributes: {
        ...(current.categoryAttributes || {}),
        [name]: value,
      },
    }));
  }

  function handleCategoryChange(value) {
    setForm((current) => ({
      ...current,
      category: value,
      customCategory: "",
      subcategory: "",
      subcategoryOther: "",
      categoryAttributes: {},
    }));
  }

  function validateForm() {
    const name = cleanString(form.name);
    const category = selectedCategory;

    if (!name) {
      toast.error(`${meta.itemLabel} name is required`);
      return false;
    }

    if (!category) {
      toast.error("Choose the product category");
      return false;
    }

    if (isOtherCategory(form.category)) {
      const normalized = category.trim().replace(/\s+/g, " ").toLowerCase();
      const existing = productCategoryOptions.find(
        (item) => item.toLowerCase() !== "other" &&
          item.trim().replace(/\s+/g, " ").toLowerCase() === normalized
      );

      if (existing) {
        toast.error(`"${existing}" already exists. Select it from the list.`);
        return false;
      }
    }

    // STORVEX_P05_IDENTIFICATION_SAFETY_V2
    // Product.serial represents one physical unit, not a collection.
    if (trackSerial && stockQty !== 1) {
      toast.error("To track a serial number or IMEI, set Opening stock to 1. Add other individually identified units separately.");
      return false;
    }

    if (trackSerial && !cleanString(form.serial)) {
      toast.error(trackingCopy.requiredMessage);
      return false;
    }

    if (costPrice === null || costPrice < 0) {
      toast.error("Enter a valid cost price");
      return false;
    }

    if (sellPrice === null || sellPrice <= 0) {
      toast.error("Enter a valid selling price");
      return false;
    }

    if (stockQty === null || !Number.isInteger(stockQty) || stockQty < 0) {
      toast.error("Enter valid starting stock");
      return false;
    }

    if (!costAccess.ready) {
      toast.error("Stock cost requirements could not be confirmed.");
      return false;
    }

    if (costAccess.active && stockQty > 0) {
      if (!costAccess.owner) {
        toast.error("Owner access is required for opening stock.");
        return false;
      }

      if (!validCost(form.costPrice) || !validEvidence(openingEvidence)) {
        toast.error("Enter the opening cost and supporting evidence.");
        return false;
      }
    }

    if (minStockLevel !== null && (!Number.isInteger(minStockLevel) || minStockLevel < 0)) {
      toast.error("Low stock alert cannot be negative");
      return false;
    }

    return true;
  }

  function buildAttributes() {
    const out = {};

    for (const field of attributeFields) {
      const value = form.categoryAttributes?.[field.name];
      if (value === undefined || value === null || value === "") continue;
      out[field.name] = field.type === "number" ? Number(value) : cleanString(value);
    }

    return out;
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (submittingRef.current) return;
    if (!validateForm()) { setActiveProductTab("inventory"); return; }
    const withDraft = activeProductTab === "online";
    if (withDraft && (!isMarketplaceOwner || catalogueLoading || catalogueError || !department)) {
      toast.error("Only the owner can save a draft. Choose a valid Marketplace category.");
      return;
    }

    submittingRef.current = true;
    setSaving(true);

    try {
      const payload = {
        name: cleanString(form.name),
        sku: cleanString(form.sku) || generatedSku,
        barcode: cleanString(form.barcode),
        serial: trackSerial ? cleanString(form.serial) : "",
        brand: cleanString(form.brand),
        notes: cleanString(form.notes),
        category: selectedCategory,
        subcategory: cleanString(form.subcategory),
        subcategoryOther: cleanString(form.subcategoryOther),
        costPrice: Number(form.costPrice),
        sellPrice: Number(form.sellPrice),
        stockQty: Number(form.stockQty),
        ...(costAccess.active && costAccess.owner && stockQty > 0 ? {
          openingUnitCost: form.costPrice.trim(),
          openingCostEvidenceReference: openingEvidence.trim(),
        } : {}),
        minStockLevel: form.minStockLevel === "" ? undefined : Number(form.minStockLevel),
        categoryAttributes: buildAttributes(),
      };

      const response = await createProduct(payload);
      const product = response?.product || response?.data?.product || response;
      const productId = product?.id;

      if (!productId) {
        toast.error("Product saved, but its ID was not returned. Check Products before trying again.");
        navigate("/app/inventory");
        return;
      }

      if (withDraft) {
        try {
          await updateProductListingDraft(productId, {
            listingTitle: cleanString(listing.title) || cleanString(form.name),
            listingDescription: cleanString(listing.description) || cleanString(form.notes),
            listingPrice: listing.price === "" ? Number(form.sellPrice) : Number(listing.price),
            listingCategory: departmentValue,
            listingSubcategory: listing.subcategory,
            listingLeafCategory: listing.leafCategory,
          });
        } catch (error) {
          toast.error("Inventory saved; online draft failed. Finish the listing from Product Details.");
          navigate(`/app/inventory/${productId}`);
          return;
        }
      }
      // Images are uploaded only after the product exists.
      // Never attempt a second product creation when an image upload fails.
      for (let index = 0; index < productImages.length; index += 1) {
        try {
          await uploadProductImage(productId, productImages[index], {
            sortOrder: index,
            isPrimary: index === 0,
          });
        } catch (uploadError) {
          toast.error("Product saved, but an image upload failed. You can finish adding images on the product page.");
          navigate(`/app/inventory/${productId}/images?setup=1`);
          return;
        }
      }

      toast.success(withDraft ? "Product and unpublished draft saved" : (productImages.length ? "Product and images saved" : "Product saved"));
      navigate(`/app/inventory/${productId}`);
    } catch (error) {
      handleSubscriptionBlockedError(error) || toast.error(error?.message || "Failed to save product");
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <main className="svx-product-page">
      <form className="svx-product-shell" onSubmit={handleSubmit}>
        {/* STORVEX_P05_APPROVED_HEADER_SECTION */}
        <header className="svx-product-hero">
          <button
            type="button"
            className="svx-product-back"
            onClick={() => navigate("/app/inventory")}
            disabled={saving}
            aria-label="Back to Products & Stock"
            title="Back to Products & Stock"
          >
            <ArrowLeft size={19} strokeWidth={2.2} />
          </button>

          <div className="svx-product-hero-copy">
            <div className="svx-p05-title-row">
              <h1>Add product</h1>
              <span className="svx-p05-title-badge">
                Products &amp; Stock
              </span>
            </div>
            <p>
              Create a new product and add it to your inventory.
            </p>
          </div>
        </header>

        {/* STORVEX_P05_TWO_TABS_STEP1: Additive tab navigation; inventory subtree remains mounted. */}
        <div className="svx-p05-tabs" role="tablist" aria-label="Product setup">
          <button type="button" role="tab" id="svx-p05-tab-inventory"
            aria-controls="svx-p05-panel-inventory" aria-selected={activeProductTab === "inventory"}
            className={activeProductTab === "inventory" ? "is-active" : ""}
            onClick={() => setActiveProductTab("inventory")} disabled={saving}>
            Product &amp; Stock
          </button>
          <button type="button" role="tab" id="svx-p05-tab-online"
            aria-controls="svx-p05-panel-online" aria-selected={activeProductTab === "online"}
            className={activeProductTab === "online" ? "is-active" : ""}
            onClick={() => setActiveProductTab("online")} disabled={saving}>
            Online Store
          </button>
        </div>
        {/* STORVEX_P05_ONLINE_UI_REFINED_V1 — UI only; keep existing draft submission and authorization. */}
        <section id="svx-p05-panel-online" role="tabpanel" aria-labelledby="svx-p05-tab-online"
          className="svx-p05-online-placeholder" hidden={activeProductTab !== "online"}>
          <div className="svx-p05-online-heading svx-p05-online-heading-premium">
            <div>
              <h2>Marketplace listing</h2>
              <p>Prepare your Marketplace listing using your existing product details.</p>
            </div>
            <span className="svx-p05-draft-badge">Unpublished draft</span>
          </div>
          <p className="svx-p05-online-info svx-p05-draft-notice"><strong>Draft only.</strong> Save the product with its Marketplace details now; publication is a separate owner action.</p>

          <div className="svx-p05-approved-grid"><div className="svx-p05-approved-left">
          <div className="svx-p05-online-group">
            <div className="svx-p05-online-group-head">
              <h3>Listing details</h3>
              <p>Customize how your product appears to shoppers.</p>
            </div>
            <div className="svx-p05-listing-grid">
              <label className="is-full">Online title<input className="svx-product-input" value={listing.title} placeholder="" onChange={e=>changeListing("title",e.target.value)} disabled={saving}/><small className="svx-p05-field-hint">{listing.title.trim() ? "Custom Marketplace title" : "Uses the product name when left blank"}</small></label>
              <label className="is-full">Online description<textarea className="svx-product-input" rows={4} value={listing.description} placeholder="" onChange={e=>changeListing("description",e.target.value)} disabled={saving}/><small className="svx-p05-field-hint">{listing.description.trim() ? "Custom Marketplace description" : "Uses the product description when left blank"}</small></label>
              <div className="svx-p05-locked-category"><span className="svx-p05-locked-label">Business category</span><div className="svx-p05-locked-value" aria-label="Business category from onboarding"><strong>{department?.label || (catalogueLoading ? "Loading business category…" : "Business category unavailable")}</strong><span aria-hidden="true">🔒</span></div></div>
              {subs.length > 0 && (
                <div className="svx-p05-taxonomy-field">
                  <label>Subcategory</label>
                  <MarketplaceTaxonomyPicker
                    value={listing.subcategory}
                    options={subs.map(n => ({ value: nodeId(n), label: n.label || nodeId(n) }))}
                    placeholder="Choose subcategory"
                    searchLabel="Search subcategories"
                    onChange={value => changeListing("subcategory", value)}
                    disabled={saving}
                  />
                </div>
              )}
              {leaves.length > 0 && (
                <div className="svx-p05-taxonomy-field">
                  <label>Product type</label>
                  <MarketplaceTaxonomyPicker
                    value={listing.leafCategory}
                    options={leaves.map(n => ({ value: nodeId(n), label: n.label || nodeId(n) }))}
                    placeholder="Choose product type"
                    searchLabel="Search product types"
                    onChange={value => changeListing("leafCategory", value)}
                    disabled={saving}
                  />
                </div>
              )}
            </div>
            {catalogueLoading && <p className="svx-p05-online-info">Loading official Marketplace categories…</p>}
            {catalogueError && <p className="svx-p05-online-error" role="alert">{catalogueError}</p>}
          </div>


          <div className="svx-p05-approved-visibility" aria-label="Marketplace visibility">
              <h3>Visibility &amp; publishing</h3>
              <p>Manage when this listing becomes visible to shoppers.</p>
              <div className="svx-p05-approved-visibility-state"><strong>Prepare an unpublished draft</strong><span>The listing is not saved until you select Save product & draft. Unpublished drafts are not visible to Marketplace customers. Publication remains a separate, owner-authorized action with server-side approval checks.</span></div>
            </div>
          </div><div className="svx-p05-approved-right">
          <div className="svx-p05-online-group">
            <div className="svx-p05-online-group-head">
              <h3>Marketplace pricing</h3>
              <p>Set the Marketplace price separately from your retail selling price.</p>
            </div>
            <div className="svx-p05-listing-grid">
              <label>Online selling price (RWF)<input className="svx-product-input" type="number" min="0" step="any" value={listing.price} placeholder="" onChange={e=>changeListing("price",e.target.value)} disabled={saving}/><small className="svx-p05-field-hint">{listing.price.trim() ? "Marketplace-specific price" : "Uses retail selling price when left blank"}</small></label>
              <div className="svx-p05-retail-comparison"><span>Inventory retail price</span><strong>RWF {Number(form.sellPrice || 0).toLocaleString("en-US")}</strong></div>
            </div>
          </div>

          <div className="svx-p05-online-group svx-p05-online-readiness">
            <div className="svx-p05-online-group-head">
              <h3>Listing readiness</h3>
              <p>Check what's required before your product can be published.</p>
            </div>
            <div className="svx-p05-checklist" aria-label="Draft details checklist">
              <div className="svx-p05-check-row"><span className="svx-p05-check-symbol is-complete">✓</span><span><strong>Product information</strong><small>Uses the inventory product information</small></span><b>Available</b></div>
              <div className="svx-p05-check-row"><span className={`svx-p05-check-symbol ${department ? "is-complete" : ""}`}>{department ? "✓" : "!"}</span><span><strong>Business category</strong><small>{department ? department.label : "Onboarding category unavailable"}</small></span><b>{department ? "Linked" : "Action needed"}</b></div>
              <div className="svx-p05-check-row"><span className={`svx-p05-check-symbol ${listing.subcategory && (!leaves.length || listing.leafCategory) ? "is-complete" : ""}`}>{listing.subcategory && (!leaves.length || listing.leafCategory) ? "✓" : "!"}</span><span><strong>Marketplace classification</strong><small>{listing.subcategory ? (leaves.length && !listing.leafCategory ? "Choose a product type" : "Subcategory selected") : "Select a subcategory"}</small></span><b>{listing.subcategory && (!leaves.length || listing.leafCategory) ? "Complete" : "Action needed"}</b></div>
              <div className="svx-p05-check-row"><span className={`svx-p05-check-symbol ${Number(listing.price || form.sellPrice) > 0 ? "is-complete" : ""}`}>{Number(listing.price || form.sellPrice) > 0 ? "✓" : "!"}</span><span><strong>Online price</strong><small>{listing.price.trim() ? "Marketplace price entered" : "Using inventory retail price"}</small></span><b>{Number(listing.price || form.sellPrice) > 0 ? "Available" : "Action needed"}</b></div>
              <div className="svx-p05-check-row"><span className="svx-p05-check-symbol">i</span><span><strong>Product images</strong><small>Approved images required to publish</small></span><b>Check images</b></div>
            </div>
            <button type="button" className="svx-p05-edit-images-link svx-p05-manage-images-button" onClick={() => setActiveProductTab("inventory")} disabled={saving}>Manage images</button>
          </div>

          </div></div>
          <div className="svx-p05-listing-actions">
            <button type="button" className="svx-product-cancel" onClick={()=>navigate("/app/inventory")} disabled={saving}>Cancel</button>
            <button type="submit" className="svx-p05-back-to-inventory" disabled={saving || !isMarketplaceOwner || catalogueLoading || !!catalogueError || !department}>{saving ? "Saving…" : "Save product & draft"}</button>
          </div>
          {!isMarketplaceOwner && <p className="svx-p05-online-error">Owner access is required to save a Marketplace draft.</p>}
        </section>
        <div id="svx-p05-panel-inventory" role="tabpanel" aria-labelledby="svx-p05-tab-inventory"
          hidden={activeProductTab !== "inventory"} className="svx-product-layout">
          <div className="svx-product-main">
            <section className="svx-product-card">
              <SectionHeader
                icon={PackagePlus}
                title={`${meta.itemLabel} details`}
                text={`Enter the main information used to find and sell this ${meta.itemLabelLower}.`}
              />

              <div className="svx-product-grid">
                <Field label={`${meta.itemLabel} name`} required>
                  <input
                    className="svx-product-input"
                    value={form.name}
                    onChange={(event) => setField("name", event.target.value)}
                    placeholder={meta.productNamePlaceholder}
                    disabled={saving}
                  />
                </Field>

                {/* STORVEX_P05_DETAILS_CLEAN_V1 */}
                {/* STORVEX_P05_EDITABLE_SKU_CATEGORY_V1 */}
                <Field
                  label="SKU"
                >
                  <input
                    className="svx-product-input"
                    value={form.sku}
                    onChange={(event) => setField("sku", event.target.value)}
                    placeholder={generatedSku || "Automatically generated"}
                    maxLength={48}
                    disabled={saving}
                  />
                </Field>

                <Field label={`${meta.itemLabel} category`} required>
                  {/* STORVEX_P05_PREMIUM_CATEGORY_SELECTOR */}
                  <ProductCategoryPicker
                    value={form.category}
                    options={productCategoryOptions}
                    onChange={handleCategoryChange}
                    disabled={saving}
                  />
                </Field>

                {isOtherCategory(form.category) ? (
                  <Field label="New category name" required>
                    <input
                      className="svx-product-input"
                      value={form.customCategory}
                      onChange={(event) => setField("customCategory", event.target.value)}
                      placeholder={`Write the ${meta.itemLabelLower} category`}
                      disabled={saving}
                    />
                  </Field>
                ) : null}

                <Field label="Brand">
                  <input
                    className="svx-product-input"
                    value={form.brand}
                    onChange={(event) => setField("brand", event.target.value)}
                    placeholder={meta.brandPlaceholder}
                    disabled={saving}
                  />
                </Field>

                {subcategoryOptions.length ? (
                  <Field label={`${meta.itemLabel} type`}>
                    <select
                      className="svx-product-input"
                      value={form.subcategory}
                      onChange={(event) => setField("subcategory", event.target.value)}
                      disabled={saving}
                    >
                      <option value="">Choose type</option>
                      {subcategoryOptions.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}

                {form.subcategory === "Other" ? (
                  <Field label="Custom type">
                    <input
                      className="svx-product-input"
                      value={form.subcategoryOther}
                      onChange={(event) => setField("subcategoryOther", event.target.value)}
                      placeholder="Write the type"
                      disabled={saving}
                    />
                  </Field>
                ) : null}



                {/* STORVEX_P05_DESCRIPTION_PERSISTENCE */}
                <Field label="Description (optional)" wide>
                  <textarea
                    className="svx-product-input svx-p05-description"
                    value={form.notes}
                    onChange={(event) => setField("notes", event.target.value)}
                    placeholder="Describe your product..."
                    rows={4}
                    maxLength={2000}
                    disabled={saving}
                  />
                </Field>

</div>
            </section>

            {/* STORVEX_P05_APPROVED_SECTION_ORDER_V1 */}
            <section className="svx-product-card svx-p05-category-details">
              <SectionHeader
                icon={Layers3}
                title="Category-specific details"
                text="Details adapt to the selected product category."
              />
              {/* STORVEX_P05_CATEGORY_DETAILS_SECTION_V1 */}
              <span className="svx-p05-category-details-badge">{meta.label}</span>

              <div className="svx-product-grid">
                {attributeFields.map((field) => (
                  <Field key={field.name} label={field.label}>
                    {field.type === "select" ? (
                      <select
                        className="svx-product-input"
                        value={form.categoryAttributes?.[field.name] || ""}
                        onChange={(event) => setAttribute(field.name, event.target.value)}
                        disabled={saving}
                      >
                        <option value="">{field.placeholder || "Choose"}</option>
                        {(field.options || []).map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={field.type === "number" ? "number" : "text"}
                        min={field.type === "number" ? "0" : undefined}
                        className="svx-product-input"
                        value={form.categoryAttributes?.[field.name] || ""}
                        onChange={(event) => setAttribute(field.name, event.target.value)}
                        placeholder={field.placeholder}
                        disabled={saving}
                      />
                    )}
                  </Field>
                ))}
              </div>
            </section>



            <section className="svx-product-card">
              <SectionHeader
                icon={BadgeCheck}
                title={trackingCopy.title}
                text={trackingCopy.question}
              />

              {/* STORVEX_P05_IDENTIFICATION_PREMIUM_V1 */}
              <div className="svx-p05-track-switch" role="group" aria-label="Product tracking method">
                <button
                  type="button"
                  aria-pressed={!trackSerial}
                  className={cx("svx-p05-track-option", !trackSerial && "is-active")}
                  onClick={() => {
                    setTrackSerial(false);
                    setField("serial", "");
                  }}
                  disabled={saving}
                >
                  Manage by quantity
                </button>
                <button
                  type="button"
                  aria-pressed={trackSerial}
                  className={cx("svx-p05-track-option", trackSerial && "is-active")}
                  onClick={() => setTrackSerial(true)}
                  disabled={saving}
                >
                  By serial / IMEI
                </button>
              </div>

              {!trackSerial ? (
                <p className="svx-p05-track-context" role="status">
                  Quantity tracking is ideal for interchangeable items. Opening stock is managed as a total quantity.
                </p>
              ) : (
                <div className="svx-p05-track-serial">
                  <p className="svx-p05-track-context">
                    Identify one physical unit. Set Opening stock to 1; add other serialized units separately.
                  </p>
                  <div className="svx-product-grid is-single">
                    <Field label={trackingCopy.inputLabel} required>
                      <input
                        className="svx-product-input"
                        value={form.serial}
                        onChange={(event) => setField("serial", event.target.value)}
                        placeholder={trackingCopy.inputPlaceholder}
                        autoComplete="off"
                        disabled={saving}
                      />
                    </Field>
                  </div>
                </div>
              )}
            </section>

            <section className="svx-product-card">
              <SectionHeader
                icon={Tags}
                title="Pricing"
                text="Set the cost and retail selling price for this product."
              />

              <div className="svx-product-grid svx-p05-price-grid">
                <Field label="Cost price" required>
                  <div className="svx-p05-currency-control">
                    <span className="svx-p05-currency-prefix" aria-hidden="true">{currencyCode || "RWF"}</span>
                    <input
                    type="number"
                    min="0"
                    className="svx-product-input svx-p05-currency-number"
                    value={form.costPrice}
                    onChange={(event) => setField("costPrice", event.target.value)}
                    placeholder="0"
                    disabled={saving}
                  />
                  </div>
                </Field>

                <Field label="Retail selling price" required>
                  <div className="svx-p05-currency-control">
                    <span className="svx-p05-currency-prefix" aria-hidden="true">{currencyCode || "RWF"}</span>
                    <input
                    type="number"
                    min="0"
                    className="svx-product-input svx-p05-currency-number"
                    value={form.sellPrice}
                    onChange={(event) => setField("sellPrice", event.target.value)}
                    placeholder="0"
                    disabled={saving}
                  />
                  </div>
                </Field>

                {/* STORVEX_P05_PRICING_MARGIN_V1: display-only gross margin */}
                <Field label="Profit margin">
                  <input
                    className="svx-product-input svx-p05-margin-output"
                    type="text"
                    value={costPrice === null || sellPrice === null || sellPrice <= 0
                      ? "—"
                      : `${(((sellPrice - costPrice) / sellPrice) * 100).toFixed(1)}%`}
                    readOnly
                    aria-label="Calculated gross profit margin"
                  />
                </Field>
              </div>
            </section>

            {/* STORVEX_P05_PRICING_REFERENCE_V2 */}
            <section className="svx-product-card svx-p05-stock-section">
              <SectionHeader
                icon={Layers3}
                title="Stock"
                text="Set the opening quantity and low-stock alert for this branch."
              />
              <div className="svx-product-grid svx-p05-stock-grid">
                <Field label="Opening stock" required>
                  <input
                    type="number"
                    min="0"
                    step="1" inputMode="numeric"
                    className="svx-product-input"
                    value={form.stockQty}
                    onChange={(event) => setField("stockQty", event.target.value)}
                    placeholder="5"
                    disabled={saving}
                  />
                </Field>

                {costAccess.active && costAccess.owner && stockQty > 0 && (
                  <Field label="Opening cost evidence" required>
                    <input
                      className="svx-product-input"
                      value={openingEvidence}
                      maxLength={250}
                      onChange={e => setOpeningEvidence(e.target.value)}
                      placeholder="Invoice or opening valuation reference"
                      disabled={saving}
                    />
                  </Field>
                )}

                <Field label="Reorder level">
                  <input
                    type="number"
                    min="0"
                    step="1" inputMode="numeric"
                    className="svx-product-input"
                    value={form.minStockLevel}
                    onChange={(event) => setField("minStockLevel", event.target.value)}
                    placeholder="2"
                    disabled={saving}
                  />
                </Field>
              </div>
            </section>


          </div>

          <aside className="svx-product-side">
            <ProductImagePicker
              files={productImages}
              onChange={setProductImages}
              disabled={saving}
            />
            <section className="svx-product-card svx-product-side-card">
              <SectionHeader
                icon={ClipboardList}
                title={`${meta.itemLabel} review`}
                text="Confirm the essential details before saving."
              />

              <div className="svx-product-summary" aria-live="polite" aria-relevant="text">
                <SummaryRow
                  label={meta.itemLabel}
                  value={form.name || `New ${meta.itemLabelLower}`}
                />
                <SummaryRow
                  label="SKU"
                  value={cleanString(form.sku) || generatedSku || "Generated on save"}
                />
                <SummaryRow
                  label="Category"
                  value={displayCategory}
                />
                <SummaryRow
                  label="Retail selling price"
                  value={formatMoney(sellPrice || 0)}
                />
                <SummaryRow
                  label="Opening stock"
                  value={stockQty === null ? "0" : formatPlain(stockQty)}
                />
                <SummaryRow
                  label="Identification"
                  value={trackSerial ? "By serial / IMEI" : "By quantity"}
                />
                <SummaryRow
                  label="Images selected"
                  value={String(productImages.length)}
                />
                <SummaryRow
                  label="Branch"
                  value={branchLabel}
                />
              </div>

              <p className="svx-product-photo-help">
                Photos are optional for internal stock. Add them when
                this item needs product images or marketplace visibility.
              </p>
            </section>

            <section className="svx-product-save-card">
              <AsyncButton
                type="submit"
                loading={saving}
                loadingText="Saving product..."
                className="svx-product-primary"
              >
                <Save size={17} strokeWidth={2.4} />
                <span>Save product</span>
              </AsyncButton>

              <button
                type="button"
                className="svx-product-cancel"
                onClick={() => navigate("/app/inventory")}
                disabled={saving}
              >
                Cancel
              </button>
            </section>
          </aside>
        </div>
      </form>
    </main>
  );
}
