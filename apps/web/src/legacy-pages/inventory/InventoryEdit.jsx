/* STORVEX_P05_IMAGE_READINESS_SIMPLE_20261120 */
/* STORVEX_P05_THREE_REFINEMENTS_20261120 */
/* STORVEX_P05_APPROVED_ONLINE_WORKSPACE_20261120 */
/* STORVEX_P05_ONLINE_PREMIUM_20261120 */
import { useEffect, useMemo, useState } from "react";
import {
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import {
  ArrowLeft,
  BadgeCheck,
  Barcode,
  ChevronRight,
  Boxes,
  ClipboardList,
  ImagePlus,
  Layers3,
  PackageCheck,
  Save,
  Tags,
} from "lucide-react";

import AsyncButton from "../../components/ui/AsyncButton";
import FormPageSkeleton from "../../components/ui/FormPageSkeleton";
import useTenantMoney from "../../hooks/useTenantMoney";
import {
  getProductById,
  getProductImages,
  deleteProductImage,
  setPrimaryProductImage,
  updateProduct,
  updateProductListingDraft,
  uploadProductImage,
  getProductCategories,
} from "../../services/inventoryApi";
import { getMarketplaceCatalogue } from "../../services/marketplaceApi";
import { useAuthRole } from "../../auth/useAuthRole";
import ProductCategoryPicker from "./ProductCategoryPicker";
import MarketplaceTaxonomyPicker from "./MarketplaceTaxonomyPicker";
import ProductImagePicker from "./ProductImagePicker";
import { getProductImageUrl } from "../../utils/productImages";
import { getActiveBranchId } from "../../services/apiClient";
import {
  inventoryQueryKeys,
  unwrapProductResponse,
} from "../../lib/inventoryQueryKeys";
import { handleSubscriptionBlockedError } from "../../utils/subscriptionError";
import {
  getBusinessProductConfig,
  getKnownProductCategories,
  getProductCategoryFields,
  getProductSubcategoryOptions,
  normalizeBusinessCategory,
} from "../../utils/productFormConfig";
import "./InventoryEdit.css";
import "./InventoryCreate.css";
import "./StorvexOnlineVisualParity.css"; // STORVEX_P05_VISUAL_PARITY_20261120
import "./InventoryEditP05.css"; // STORVEX_P05_EDIT_V2
import "./InventoryEditMatchAdd.css"; // STORVEX_P05_EDIT_MATCH_ADD_V1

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

function allKnownCategoryOptions() {
  return getKnownProductCategories();
}

function categorySelectValue(category, options = allKnownCategoryOptions()) {
  const clean = cleanString(category);
  if (!clean) return "";
  return options.includes(clean) ? clean : "Other";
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
  }).format(Number.isFinite(n) ? n : 0);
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

function productStock(product) {
  return Number(product?.effectiveStockQty ?? product?.branchStockQty ?? product?.stockQty ?? 0);
}

// STORVEX_P05_FOUR_UI_FIXES_V1: Only presentation changes; identifiers remain unchanged.
function branchLabel(product) {
  const scope = product?.branchScope || {};
  const name =
    cleanString(scope?.name || scope?.branchName) ||
    cleanString(localStorage.getItem("activeBranchName"));
  if (name) return name;
  const code = cleanString(scope?.code || scope?.branchCode) ||
    cleanString(localStorage.getItem("activeBranchCode"));
  // If a legacy record has no friendly name, never show raw underscore separators.
  return code ? code.replace(/_/g, " ") : "Current branch";
}



function productStatus(product) {
  const qty = productStock(product);
  const min = Number(product?.minStockLevel ?? 0);

  if (qty <= 0) return { label: "Out of stock", tone: "danger" };
  if (min > 0 && qty <= min) return { label: "Low stock", tone: "warning" };

  return { label: "In stock", tone: "success" };
}

function listingStatus(product) {
  const status = cleanString(product?.marketplaceStatus).toUpperCase();

  if (status === "PUBLISHED") return { label: "Published", tone: "success" };
  if (status === "DRAFT") return { label: "Draft", tone: "warning" };
  if (status === "UNPUBLISHED") return { label: "Unpublished", tone: "neutral" };

  return { label: "Internal only", tone: "neutral" };
}

function currentAttributes(product) {
  const raw =
    product?.categoryAttributes ||
    product?.marketplaceAttributes ||
    product?.attributes ||
    {};

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

  return raw;
}

function Field({ label, required = false, help, children, wide = false }) {
  return (
    <label className={cx("svx-edit-field", wide && "is-wide")}>
      <span className="svx-edit-field-label">
        {label}
        {required ? <strong>*</strong> : null}
      </span>
      {children}
      {help ? <span className="svx-edit-field-help">{help}</span> : null}
    </label>
  );
}

function SectionHeader({ icon: Icon, title, text }) {
  return (
    <div className="svx-edit-section-head">
      <span className="svx-edit-section-icon" aria-hidden="true">
        <Icon size={20} strokeWidth={2.2} />
      </span>

      <div>
        <div className="svx-edit-section-title-row">
          <h2>{title}</h2>
        </div>
        <p>{text}</p>
      </div>
    </div>
  );
}

function SummaryRow({ label, value, tone }) {
  return (
    <div className={cx("svx-edit-summary-row", "svx-product-summary-row", label === "SKU" && "is-sku", tone && `is-${tone}`)}>
      <span>{label}</span>
      <strong title={typeof value === "string" ? value : undefined}>{value}</strong>
    </div>
  );
}





function ExistingProductPhotos({ productId, onChanged }) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [imageFailed, setImageFailed] = useState(false);

  const photosQuery = useQuery({
    queryKey: inventoryQueryKeys.productImages(productId),
    queryFn: async () => {
      const response = await getProductImages(productId);
      if (!Array.isArray(response?.images)) {
        throw new Error("Unable to load product images");
      }
      return response.images;
    },
    enabled: Boolean(productId),
    staleTime: 30000,
    retry: 1,
  });

  const photos = (photosQuery.data || [])
    .filter((photo) =>
      String(photo?.imageType || "ORIGINAL").toUpperCase() !== "CLEANED"
      && Boolean(getProductImageUrl(photo))
    )
    .sort(
      (a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary))
    );

  const selected = photos.find((photo) => photo.id === selectedId)
    || photos[0]
    || null;

  useEffect(() => {
    setImageFailed(false);
  }, [selected?.id]);

  async function refreshPhotos() {
    await Promise.allSettled([
      queryClient.invalidateQueries({
        queryKey: inventoryQueryKeys.productImages(productId),
      }),
      onChanged?.(),
    ]);
  }

  async function makeMain() {
    if (!selected?.id || busy || selected.isPrimary) return;
    setBusy("main");
    try {
      await setPrimaryProductImage(productId, selected.id);
      await refreshPhotos();
      toast.success("Main product photo updated");
    } catch (error) {
      toast.error(error?.message || "Failed to update main photo");
    } finally {
      setBusy("");
    }
  }

  async function removeSelected() {
    if (!selected?.id || busy) return;
    if (confirmId !== selected.id) {
      setConfirmId(selected.id);
      return;
    }
    setBusy("delete");
    try {
      await deleteProductImage(productId, selected.id);
      setSelectedId("");
      setConfirmId("");
      await refreshPhotos();
      toast.success("Photo removed");
    } catch (error) {
      toast.error(error?.message || "Failed to remove photo");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="svx-edit-featured-gallery">
      <div className="svx-edit-featured-heading">
        <strong>Saved product photos</strong>
        <span>{photosQuery.isSuccess ? photos.length + " saved" : ""}</span>
      </div>

      {photosQuery.isPending ? (
        <p className="svx-edit-featured-message">Loading product photos...</p>
      ) : photosQuery.isError ? (
        <div className="svx-edit-featured-message">
          Could not load saved photos.
          <button type="button" onClick={() => photosQuery.refetch()}>
            Retry
          </button>
        </div>
      ) : !selected ? (
        <p className="svx-edit-featured-message">
          No saved photos yet. Add photos below.
        </p>
      ) : (
        <>
          <div className="svx-edit-featured-image">
            {imageFailed ? (
              <span>Image unavailable</span>
            ) : (
              <img
                src={getProductImageUrl(selected)}
                alt={selected.altText || "Product photo"}
                onError={() => setImageFailed(true)}
              />
            )}
          </div>

          {photos.length > 1 && (
            <div className="svx-edit-featured-thumbs" aria-label="Product photo gallery">
              {photos.map((photo, index) => (
                <button
                  type="button"
                  key={photo.id}
                  className={selected.id === photo.id ? "is-selected" : ""}
                  onClick={() => {
                    setSelectedId(photo.id);
                    setConfirmId("");
                  }}
                  aria-label={`View photo ${index + 1}`}
                  aria-pressed={selected.id === photo.id}
                >
                  <img src={getProductImageUrl(photo)} alt="" />
                </button>
              ))}
            </div>
          )}

          <div className="svx-edit-featured-actions">
            {selected.isPrimary ? (
              <span className="svx-edit-featured-main">Main photo</span>
            ) : (
              <button type="button" disabled={Boolean(busy)} onClick={makeMain}>
                Set as main
              </button>
            )}

            {confirmId === selected.id ? (
              <div className="svx-edit-featured-confirm">
                <p>Delete this original photo and any prepared version?</p>
                <button type="button" disabled={Boolean(busy)} onClick={removeSelected}>
                  Confirm delete
                </button>
                <button type="button" disabled={Boolean(busy)} onClick={() => setConfirmId("")}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => setConfirmId(selected.id)}
              >
                Remove photo
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function InventoryEdit() {
  const { currencyCode, formatMoney } = useTenantMoney();
  const isMarketplaceOwner = useAuthRole() === "OWNER";
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [workspace, setWorkspace] = useState(() => readCachedWorkspace());
  const [activeBranchId, setActiveBranchId] = useState(
    () => getActiveBranchId() || "default",
  );

  const productQueryKey = inventoryQueryKeys.product(
    activeBranchId,
    id,
  );

  const productQuery = useQuery({
    queryKey: productQueryKey,
    queryFn: async () => {
      const response = await getProductById(id);
      return unwrapProductResponse(response);
    },
    enabled: Boolean(id),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const product = productQuery.data || null;
  const loading = productQuery.isPending;
  const [saving, setSaving] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  // STORVEX_P05_DRAFT_SAVE_STATUS_MINIMAL_20261120
  const [draftEditState, setDraftEditState] = useState("idle");
  const [activeProductTab, setActiveProductTab] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "online" ? "online" : "inventory");
  const [listingForm, setListingForm] = useState({ title: "", description: "", price: "", subcategory: "", leafCategory: "" });
  const [catalogue, setCatalogue] = useState([]);
  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [catalogueError, setCatalogueError] = useState("");
  const [imageFiles, setImageFiles] = useState([]);
  const [imageSaving, setImageSaving] = useState(false);
  const [savedCategories, setSavedCategories] = useState([]);
  const [trackSerial, setTrackSerial] = useState(false);
  const [form, setForm] = useState({
    name: "",
    sku: "",
    barcode: "",
    serial: "",
    brand: "",
    category: "",
    customCategory: "",
    subcategory: "",
    subcategoryOther: "",
    costPrice: "",
    sellPrice: "",
    minStockLevel: "",
    categoryAttributes: {},
    notes: "",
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

  useEffect(() => {
    function refreshActiveBranch() {
      setActiveBranchId(
        getActiveBranchId() || "default",
      );
    }

    function handleStorage(event) {
      if (
        event.key === "storvex_active_branch_id" ||
        event.key === WORKSPACE_CACHE_KEY
      ) {
        refreshActiveBranch();
      }
    }

    window.addEventListener(
      "storvex:workspace-refreshed",
      refreshActiveBranch,
    );
    window.addEventListener(
      "storage",
      handleStorage,
    );

    return () => {
      window.removeEventListener(
        "storvex:workspace-refreshed",
        refreshActiveBranch,
      );
      window.removeEventListener(
        "storage",
        handleStorage,
      );
    };
  }, []);

  useEffect(() => {
    if (!productQuery.error) return;

    console.error(
      "Product edit load failed:",
      productQuery.error,
    );

    toast.error(
      productQuery.error?.message ||
        "Failed to load product",
      {
        id: `inventory-product-${id}-edit-error`,
      },
    );

    navigate("/app/inventory");
  }, [
    id,
    navigate,
    productQuery.error,
  ]);

  useEffect(() => {
    if (!product?.id) return;

    setTrackSerial(
      Boolean(cleanString(product.serial)),
    );

    setForm({
      name: cleanString(product.name),
      sku: cleanString(product.sku),
      barcode: cleanString(product.barcode),
      serial: cleanString(product.serial),
      brand: cleanString(product.brand),
      category: categorySelectValue(
        cleanString(product.category),
      ),
      customCategory:
        allKnownCategoryOptions().includes(
          cleanString(product.category),
        )
          ? ""
          : cleanString(product.category),
      subcategory: cleanString(product.subcategory),
      subcategoryOther: cleanString(
        product.subcategoryOther,
      ),
      costPrice:
        product.costPrice === null ||
        product.costPrice === undefined
          ? ""
          : String(product.costPrice),
      sellPrice:
        product.sellPrice === null ||
        product.sellPrice === undefined
          ? product.price === null ||
            product.price === undefined
            ? ""
            : String(product.price)
          : String(product.sellPrice),
      minStockLevel:
        product.minStockLevel === null ||
        product.minStockLevel === undefined
          ? ""
          : String(product.minStockLevel),
      categoryAttributes:
        currentAttributes(product),
      notes: cleanString(product.notes),
    });
    setListingForm({
      title: cleanString(product.marketplaceTitle),
      description: cleanString(product.marketplaceDescription),
      price: product.marketplacePrice == null ? "" : String(product.marketplacePrice),
      subcategory: cleanString(product.marketplaceSubcategory),
      leafCategory: cleanString(product.marketplaceLeafCategory),
    });
  }, [product]);

  useEffect(() => {
    let active = true;
    getProductCategories().then(data => {
      if (active) setSavedCategories(Array.isArray(data?.categories) ? data.categories.filter(v => typeof v === "string") : []);
    }).catch(() => { if (active) setSavedCategories([]); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (activeProductTab !== "online") return;
    let active = true;
    setCatalogueLoading(true);
    setCatalogueError("");
    getMarketplaceCatalogue().then(data => {
      if (!active) return;
      if (!Array.isArray(data?.categories)) throw new Error("Official Marketplace categories are unavailable");
      setCatalogue(data.categories);
    }).catch(() => { if (active) setCatalogueError("Could not load official Marketplace categories"); })
      .finally(() => { if (active) setCatalogueLoading(false); });
    return () => { active = false; };
  }, [activeProductTab]);

  const businessCategory = businessCategoryFromWorkspace(workspace);
  const meta = getBusinessProductConfig(businessCategory);
  const trackingCopy = meta.tracking;
  const productCategoryOptions = useMemo(() => {
    const seen = new Set();
    const all = [];
    for (const raw of [...meta.categories, ...savedCategories]) {
      const val = typeof raw === "string" ? raw.trim() : "";
      const key = val.toLocaleLowerCase();
      if (!key || key === "other" || seen.has(key)) continue;
      seen.add(key);
      all.push(val);
    }
    return [...all, "Other"];
  }, [meta.categories, savedCategories]);
  const nodeId = node => String(node?.slug || node?.key || node?.label || "");
  const departments = catalogue.filter(node => businessCategory && String(node?.key || "").toUpperCase() === businessCategory);
  const department = departments.length === 1 ? departments[0] : null;
  const subs = Array.isArray(department?.children) ? department.children : [];
  const selectedSub = subs.find(node => nodeId(node) === listingForm.subcategory);
  const leaves = Array.isArray(selectedSub?.children) ? selectedSub.children : [];
  function updateListingField(name, value) {
    setDraftEditState("unsaved");
    setListingForm(old => ({ ...old, [name]: value,
      ...(name === "subcategory" ? { leafCategory: "" } : {}) }));
  }
  const selectedCategory = isOtherCategory(form.category)
    ? cleanString(form.customCategory)
    : cleanString(form.category);
  const displayCategory = selectedCategory || form.category || meta.label;
  const generatedSku = makeSku({
    brand: form.brand,
    category: selectedCategory || meta.label,
    name: form.name,
  });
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

  const status = productStatus(product);
  const listing = listingStatus(product);
  // STORVEX_P05_DRAFT_DIRTY_GUARD_20261120
  // Compare editable values with the last persisted Marketplace draft.
  // INTERNAL products have no saved draft and may create their first draft.
  const draftHasChanges = Boolean(product) && (
    String(product.marketplaceStatus || "").toUpperCase() !== "DRAFT" ||
    cleanString(listingForm.title) !== cleanString(product.marketplaceTitle) ||
    cleanString(listingForm.description) !== cleanString(product.marketplaceDescription) ||
    cleanString(listingForm.subcategory) !== cleanString(product.marketplaceSubcategory) ||
    cleanString(listingForm.leafCategory) !== cleanString(product.marketplaceLeafCategory) ||
    (listingForm.price.trim() === "" ? null : Number(listingForm.price)) !==
      (product.marketplacePrice == null ? null : Number(product.marketplacePrice))
  );
  const qty = productStock(product);
  const costPrice = parseNumber(form.costPrice);
  const sellPrice = parseNumber(form.sellPrice);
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

  async function saveMarketplaceDraft() {
    if (saving || draftSaving || !draftHasChanges) return;
    if (!isMarketplaceOwner) { toast.error("Owner access is required for Marketplace drafts"); return; }
    if (catalogueLoading || catalogueError || !department) { toast.error("Your onboarding category is not available in the official Marketplace catalogue"); return; }
    const price = listingForm.price.trim() === "" ? Number(form.sellPrice) : Number(listingForm.price);
    if (!Number.isFinite(price) || price <= 0) { toast.error("Enter a valid online selling price"); return; }
    // Marketplace draft only. No inventory mutation, and never publish.
    setDraftSaving(true);
    try {
      await updateProductListingDraft(id, {
        listingTitle: cleanString(listingForm.title) || cleanString(product.name),
        listingDescription: cleanString(listingForm.description) || cleanString(product.notes),
        listingPrice: price,
        listingCategory: nodeId(department),
        listingSubcategory: listingForm.subcategory,
        listingLeafCategory: listingForm.leafCategory,
      });
      await productQuery.refetch();
      await queryClient.invalidateQueries({ queryKey: inventoryQueryKeys.productLists() });
      setDraftEditState("saved");
      toast.success("Unpublished Marketplace draft saved");
    } catch (error) {
      handleSubscriptionBlockedError(error) || toast.error(error?.message || "Failed to save Marketplace draft");
    } finally { setDraftSaving(false); }
  }

  // STORVEX_P05_EDIT_IMAGE_SAVE_V1: Edit Save changes also uploads selected product photos.
  async function saveImages() {
    if (!imageFiles.length) return true;
    setImageSaving(true);
    let uploaded = 0;
    try {
      for (const file of imageFiles) {
        await uploadProductImage(id, file);
        uploaded += 1;
      }
      setImageFiles([]);
      await Promise.allSettled([
        productQuery.refetch(),
        queryClient.invalidateQueries({
          queryKey: inventoryQueryKeys.productImages(id),
        }),
      ]);
      return true;
    } catch (error) {
      if (uploaded) setImageFiles(old => old.slice(uploaded));
      toast.error(error?.message || "Image upload failed; product data remains saved. Retry with Save changes.");
      return false;
    } finally { setImageSaving(false); }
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

    if (trackSerial && !cleanString(form.serial)) {
      toast.error(trackingCopy.requiredMessage);
      return false;
    }


    if (minStockLevel !== null && minStockLevel < 0) {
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
    if (saving || imageSaving || draftSaving) return;

    if (!validateForm()) return;

    setSaving(true);

    try {
      const payload = {
        name: cleanString(form.name),
        notes: cleanString(form.notes),
        sku: generatedSku || cleanString(form.sku),
        barcode: cleanString(form.barcode),
        serial: trackSerial ? cleanString(form.serial) : "",
        brand: cleanString(form.brand),
        category: selectedCategory,
        subcategory: cleanString(form.subcategory),
        subcategoryOther: cleanString(form.subcategoryOther),
        minStockLevel: form.minStockLevel === "" ? undefined : Number(form.minStockLevel),
        categoryAttributes: buildAttributes(),
      };

      const response = await updateProduct(
        id,
        payload,
      );

      const updatedProduct =
        unwrapProductResponse(response);

      if (updatedProduct?.id) {
        queryClient.setQueryData(
          productQueryKey,
          updatedProduct,
        );
      } else {
        await productQuery.refetch();
      }

      queryClient.invalidateQueries({
        queryKey:
          inventoryQueryKeys.productLists(),
      });
      queryClient.invalidateQueries({
        queryKey:
          inventoryQueryKeys.summaries(),
      });

      // Product update is committed first. An image failure does not undo the product update.
      // Remain on Edit Product with any unuploaded images selected for retry.
      if (imageFiles.length) {
        const uploaded = await saveImages();
        if (!uploaded) {
          toast.success("Product changes saved. Retry the remaining images.");
          return;
        }
      }
      toast.success("Product updated");
      navigate(`/app/inventory/${id}`);
    } catch (error) {
      handleSubscriptionBlockedError(error) || toast.error(error?.message || "Failed to update product");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <FormPageSkeleton title="Loading product" />;
  }

  if (!product) {
    return null;
  }

  return (
    <main className="svx-edit-page svx-product-page svx-p05-edit-matched">
      <form className="svx-edit-shell svx-product-shell" onSubmit={handleSubmit}>

        <header className="svx-edit-hero svx-product-hero">
          <Link
            to={`/app/inventory/${product.id}`}
            className="svx-edit-back" aria-label="Back to product details" title="Back to product details"
          >
            <ArrowLeft size={18} strokeWidth={2.4} />

          </Link>

          <div className="svx-edit-hero-copy svx-product-hero-copy">
            <p className="svx-edit-kicker">
              {meta.eyebrow}
            </p>

            <h1>Edit {meta.itemLabelLower}</h1>

            <p>
              Update its information and price. Stock quantity
              remains protected and is changed through Update stock.
            </p>
          </div>
        </header>

        <div className="svx-p05-tabs" role="tablist" aria-label="Product setup">
          <button type="button" role="tab" id="svx-edit-tab-stock" aria-selected={activeProductTab === "inventory"}
            aria-controls="svx-edit-panel-stock" className={activeProductTab === "inventory" ? "is-active" : ""}
            onClick={() => setActiveProductTab("inventory")} disabled={saving || draftSaving}>Product &amp; Stock</button>
          <button type="button" role="tab" id="svx-edit-tab-online" aria-selected={activeProductTab === "online"}
            aria-controls="svx-edit-panel-online" className={activeProductTab === "online" ? "is-active" : ""}
            onClick={() => setActiveProductTab("online")} disabled={saving || draftSaving}>Online Store</button>
        </div>

        <section id="svx-edit-panel-online" role="tabpanel" aria-labelledby="svx-edit-tab-online"
          className="svx-p05-online-placeholder" hidden={activeProductTab !== "online"}
          onKeyDown={event => { if (event.key === "Enter" && event.target.tagName === "INPUT") event.preventDefault(); }}>
          <div className="svx-p05-online-heading svx-p05-online-heading-premium">
            <div><h2>Marketplace listing</h2><p>Manage this product's Marketplace listing without changing inventory.</p></div>
            <span className="svx-p05-draft-badge">{listing.label}</span>
            {listing.label === "Draft" && <span className="svx-p05-inline-save-status" role="status" aria-live="polite">
              {draftHasChanges ? "Unsaved changes" : "All changes saved"}
            </span>}
          </div>
          <p className="svx-p05-online-info svx-p05-draft-notice"><strong>Draft only.</strong> Changes here do not affect inventory or publish the product.</p>
          {listing.label === "Published" && <p className="svx-p05-online-error" role="alert">This product is published. Review the live listing carefully before changing its details.</p>}
          <div className="svx-p05-approved-grid"><div className="svx-p05-approved-left">
          <div className="svx-p05-online-group">
            <div className="svx-p05-online-group-head"><h3>Listing details</h3><p>Customize how your product appears to shoppers.</p></div>
            <div className="svx-p05-listing-grid">
              <label className="is-full">Online title<input className="svx-product-input" value={listingForm.title} placeholder=""
                onChange={e => updateListingField("title", e.target.value)} disabled={draftSaving}/><small className="svx-p05-field-hint">{listingForm.title.trim() ? "Custom Marketplace title" : "Uses the inventory product name when left blank"}</small></label>
              <label className="is-full">Online description<textarea className="svx-product-input" rows={4} value={listingForm.description}
                placeholder="" onChange={e => updateListingField("description", e.target.value)} disabled={draftSaving}/><small className="svx-p05-field-hint">{listingForm.description.trim() ? "Custom Marketplace description" : "Uses the inventory product description when left blank"}</small></label>
              <div className="svx-p05-locked-category"><span className="svx-p05-locked-label">Business category</span>
                <div className="svx-p05-locked-value"><strong>{department?.label || (catalogueLoading ? "Loading business category…" : "Business category unavailable")}</strong>
                <span aria-hidden="true">🔒</span></div></div>
              {subs.length > 0 && <div className="svx-p05-taxonomy-field"><label>Subcategory</label>
                <MarketplaceTaxonomyPicker value={listingForm.subcategory} options={subs.map(n => ({ value: nodeId(n), label: n.label || nodeId(n) }))}
                  placeholder="Choose subcategory" searchLabel="Search subcategories" onChange={value => updateListingField("subcategory", value)} disabled={draftSaving}/></div>}
              {leaves.length > 0 && <div className="svx-p05-taxonomy-field"><label>Product type</label>
                <MarketplaceTaxonomyPicker value={listingForm.leafCategory} options={leaves.map(n => ({ value: nodeId(n), label: n.label || nodeId(n) }))}
                  placeholder="Choose product type" searchLabel="Search product types" onChange={value => updateListingField("leafCategory", value)} disabled={draftSaving}/></div>}
            </div>
            {catalogueLoading && <p className="svx-p05-online-info">Loading official Marketplace categories…</p>}
            {catalogueError && <p className="svx-p05-online-error" role="alert">{catalogueError}</p>}
          </div>

          <div className="svx-p05-approved-visibility" aria-label="Marketplace visibility">
              <h3>Visibility &amp; publishing</h3>
              <p>Manage when this listing becomes visible to shoppers.</p>
              <div className="svx-p05-approved-visibility-state"><strong>Marketplace listing status: {listing.label}</strong><span>Unpublished drafts are not visible to Marketplace customers. Publication remains a separate, owner-authorized action with server-side approval checks.</span></div>
            </div>
          </div><div className="svx-p05-approved-right">
          <div className="svx-p05-online-group">
            <div className="svx-p05-online-group-head"><h3>Marketplace pricing</h3><p>Set your online price separately from the retail selling price.</p></div>
            <div className="svx-p05-listing-grid"><label>Online selling price ({currencyCode || "RWF"})
              <input className="svx-product-input" type="number" min="0" step="any" value={listingForm.price}
                placeholder=""
                onChange={e => updateListingField("price", e.target.value)} disabled={draftSaving}/><small className="svx-p05-field-hint">{listingForm.price.trim() ? "Marketplace-specific price" : "Uses retail selling price when left blank"}</small></label><div className="svx-p05-retail-comparison"><span>Inventory retail price</span><strong>{currencyCode || "RWF"} {Number(form.sellPrice || 0).toLocaleString("en-US")}</strong></div></div>
          </div>
          <div className="svx-p05-online-group svx-p05-online-readiness">
            <div className="svx-p05-online-group-head"><h3>Listing readiness</h3><p>Check the requirements before publishing.</p></div>
            <div className="svx-p05-checklist" aria-label="Draft details checklist">
              <div className="svx-p05-check-row"><span className="svx-p05-check-symbol is-complete">✓</span><span><strong>Product information</strong><small>Linked to this inventory product</small></span><b>Available</b></div>
              <div className="svx-p05-check-row"><span className={`svx-p05-check-symbol ${department ? "is-complete" : ""}`}>{department ? "✓" : "!"}</span><span><strong>Business category</strong><small>{department ? department.label : "Onboarding category unavailable"}</small></span><b>{department ? "Linked" : "Action needed"}</b></div>
              <div className="svx-p05-check-row"><span className={`svx-p05-check-symbol ${listingForm.subcategory && (!leaves.length || listingForm.leafCategory) ? "is-complete" : ""}`}>{listingForm.subcategory && (!leaves.length || listingForm.leafCategory) ? "✓" : "!"}</span><span><strong>Marketplace classification</strong><small>{listingForm.subcategory ? (leaves.length && !listingForm.leafCategory ? "Choose a product type" : "Subcategory selected") : "Select a subcategory"}</small></span><b>{listingForm.subcategory && (!leaves.length || listingForm.leafCategory) ? "Complete" : "Action needed"}</b></div>
              <div className="svx-p05-check-row"><span className={`svx-p05-check-symbol ${Number(listingForm.price || form.sellPrice) > 0 ? "is-complete" : ""}`}>{Number(listingForm.price || form.sellPrice) > 0 ? "✓" : "!"}</span><span><strong>Online price</strong><small>{listingForm.price.trim() ? "Marketplace price entered" : "Using inventory retail price"}</small></span><b>{Number(listingForm.price || form.sellPrice) > 0 ? "Available" : "Action needed"}</b></div>
              <div className="svx-p05-check-row"><span className="svx-p05-check-symbol">i</span><span><strong>Product images</strong><small>Approved images required to publish</small></span><b>Check images</b></div>
            </div>

            <Link className="svx-p05-edit-images-link svx-p05-manage-images-button" to={`/app/inventory/${id}/images`}>Manage images</Link>
          </div>
          </div></div>
          <div className="svx-p05-listing-actions">
            <button type="button" className="svx-product-cancel" onClick={() => navigate(`/app/inventory/${id}`)} disabled={draftSaving}>Cancel</button>
            <button type="button" className="svx-p05-back-to-inventory" onClick={saveMarketplaceDraft}
              disabled={saving || draftSaving || !isMarketplaceOwner || catalogueLoading || !!catalogueError || !department || listing.label === "Published" || !draftHasChanges}>
              {draftSaving ? "Saving…" : "Save unpublished draft"}</button>
          </div>
          {!isMarketplaceOwner && <p className="svx-p05-online-error">Owner access is required to save a Marketplace draft.</p>}
        </section>

        <div id="svx-edit-panel-stock" role="tabpanel" aria-labelledby="svx-edit-tab-stock"
          hidden={activeProductTab !== "inventory"} className="svx-edit-layout svx-product-layout">
          <div className="svx-edit-main svx-product-main">
            <section className="svx-edit-card svx-product-card">
              <SectionHeader
                icon={PackageCheck}
                title={`${meta.itemLabel} details`}
                text={`Update the main information used to find and sell this ${meta.itemLabelLower}.`}
              />

              <div className="svx-edit-grid">
                <Field label={`${meta.itemLabel} name`} required wide>
                  <input
                    className="svx-edit-input"
                    value={form.name}
                    onChange={(event) => setField("name", event.target.value)}
                    placeholder={meta.productNamePlaceholder}
                    disabled={saving}
                  />
                </Field>

                <Field label="Description" wide>
                  <textarea className="svx-edit-input svx-p05-edit-description" rows={3} value={form.notes}
                    onChange={event => setField("notes", event.target.value)} placeholder="Optional inventory description" disabled={saving}/>
                </Field>

                <Field label={`${meta.itemLabel} category`} required>
                  <ProductCategoryPicker value={form.category} options={productCategoryOptions}
                    onChange={handleCategoryChange} disabled={saving} />
                </Field>

                {isOtherCategory(form.category) ? (
                  <Field label="Custom category" required>
                    <input
                      className="svx-edit-input"
                      value={form.customCategory}
                      onChange={(event) => setField("customCategory", event.target.value)}
                      placeholder={`Write the ${meta.itemLabelLower} category`}
                      disabled={saving}
                    />
                  </Field>
                ) : null}

                <Field label="Brand">
                  <input
                    className="svx-edit-input"
                    value={form.brand}
                    onChange={(event) => setField("brand", event.target.value)}
                    placeholder={meta.brandPlaceholder}
                    disabled={saving}
                  />
                </Field>

                {subcategoryOptions.length ? (
                  <Field label={`${meta.itemLabel} type`}>
                    <MarketplaceTaxonomyPicker value={form.subcategory}
                      options={subcategoryOptions.map(item => ({ value: item, label: item }))}
                      onChange={value => setField("subcategory", value)} placeholder="Choose type"
                      searchLabel="Search product types" disabled={saving} />
                  </Field>
                ) : null}

                {form.subcategory === "Other" ? (
                  <Field label="Custom type">
                    <input
                      className="svx-edit-input"
                      value={form.subcategoryOther}
                      onChange={(event) => setField("subcategoryOther", event.target.value)}
                      placeholder="Write the type"
                      disabled={saving}
                    />
                  </Field>
                ) : null}

                <Field label="SKU">
                  <input
                    className="svx-edit-input"
                    value={generatedSku || cleanString(form.sku) || "Auto-generated after product name"}
                    readOnly
                    disabled
                  />
                </Field>

                <Field label="Barcode">
                  <input
                    className="svx-edit-input"
                    value={form.barcode}
                    onChange={(event) => setField("barcode", event.target.value)}
                    placeholder="Scan or enter barcode"
                    disabled={saving}
                  />
                </Field>
              </div>
            </section>

            <section className="svx-edit-card svx-product-card">
              <SectionHeader
                icon={Layers3}
                title={`${meta.itemLabel} specifications`}
                text={`Only details relevant to this ${meta.itemLabelLower} category are shown.`}
              />

              <div className="svx-edit-grid">
                {attributeFields.map((field) => (
                  <Field key={field.name} label={field.label}>
                    {field.type === "select" ? (
                      <MarketplaceTaxonomyPicker value={form.categoryAttributes?.[field.name] || ""}
                        options={(field.options || []).map(item => ({ value: item, label: item }))}
                        onChange={value => setAttribute(field.name, value)}
                        placeholder={field.placeholder || "Choose"} searchLabel={`Search ${field.label.toLowerCase()}`}
                        disabled={saving} />
                    ) : (
                      <input
                        type={field.type === "number" ? "number" : "text"}
                        min={field.type === "number" ? "0" : undefined}
                        className="svx-edit-input"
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

            <section className="svx-edit-card svx-product-card">
              <SectionHeader
                icon={BadgeCheck}
                title={trackingCopy.title}
                text={trackingCopy.question}
              />

              {/* STORVEX_P05_EDIT_CONTROLS_PARITY_V1 — Same identification selector as Add Product. */}
              <div className="svx-p05-track-switch" role="group" aria-label="Product tracking method">
                <button type="button" aria-pressed={!trackSerial}
                  className={cx("svx-p05-track-option", !trackSerial && "is-active")}
                  onClick={() => { setTrackSerial(false); setField("serial", ""); }}
                  disabled={saving}>
                  Manage by quantity
                </button>
                <button type="button" aria-pressed={trackSerial}
                  className={cx("svx-p05-track-option", trackSerial && "is-active")}
                  onClick={() => setTrackSerial(true)} disabled={saving}>
                  By serial / IMEI
                </button>
              </div>
              {!trackSerial && (
                <p className="svx-p05-track-context">
                  Quantity tracking is ideal for interchangeable items. Adjust current stock through Update stock.
                </p>
              )}
              {trackSerial ? (
                <div className="svx-edit-grid is-single">
                  <Field label={trackingCopy.inputLabel} required>
                    <input
                      className="svx-edit-input"
                      value={form.serial}
                      onChange={(event) => setField("serial", event.target.value)}
                      placeholder={trackingCopy.inputPlaceholder}
                      disabled={saving}
                    />
                  </Field>
                </div>
              ) : null}
            </section>

            <section className="svx-edit-card svx-product-card">
              <SectionHeader
                icon={Tags}
                title="Price and alerts"
                text="Edit the low-stock alert. Manage price and count corrections in Stock / Corrections."
              />

              <div className="svx-edit-grid">
                <Field label={`Cost price${currencyCode ? ` (${currencyCode})` : ""}`}>
                  <input
                    type="number"
                    min="0"
                    className="svx-edit-input"
                    readOnly
                    title="Change this value through Stock / Corrections"
                    value={form.costPrice}
                    onChange={(event) => setField("costPrice", event.target.value)}
                    placeholder="0"
                    disabled={saving}
                  />
                </Field>

                <Field label={`Selling price${currencyCode ? ` (${currencyCode})` : ""}`}>
                  <input
                    type="number"
                    min="0"
                    className="svx-edit-input"
                    readOnly
                    title="Change this value through Stock / Corrections"
                    value={form.sellPrice}
                    onChange={(event) => setField("sellPrice", event.target.value)}
                    placeholder="0"
                    disabled={saving}
                  />
                </Field>

                <Field label="Current stock">
                  <input
                    className="svx-edit-input"
                    value={formatPlain(qty)}
                    disabled
                    readOnly
                  />
                </Field>

                <Field label="Low stock alert">
                  <input
                    type="number"
                    min="0"
                    className="svx-edit-input"
                    value={form.minStockLevel}
                    onChange={(event) => setField("minStockLevel", event.target.value)}
                    placeholder="2"
                    disabled={saving}
                  />
                </Field>
              </div>

              <div className="svx-edit-stock-note">
                <Boxes size={17} strokeWidth={2.35} />
                <span>
                  Current stock is read-only here. Use Update stock to record restocks, losses, or count corrections.
                </span>
              </div>
            </section>
          </div>

          <aside className="svx-edit-side svx-product-side">
            <section className="svx-edit-card svx-p05-edit-image-section">
              <ExistingProductPhotos
                productId={id}
                onChanged={() => productQuery.refetch()}
              />
              <details className="svx-edit-add-images" open={imageFiles.length > 0 || undefined}>
                <summary>Add product photos</summary>
                <ProductImagePicker
                  files={imageFiles}
                  onChange={setImageFiles}
                  disabled={imageSaving || saving}
                />
                <p>Selected photos are uploaded when you click Save changes.</p>
              </details>
              <Link className="svx-p05-edit-images-link" to={`/app/inventory/${id}/images`}>
                Advanced image preparation and Marketplace approvals
                <ChevronRight size={16} />
              </Link>
            </section>
            <section className="svx-edit-card svx-product-card svx-edit-side-card svx-product-side-card">
              <SectionHeader
                icon={ClipboardList}
                title={`${meta.itemLabel} review`}
                text="Confirm the essential details before saving."
              />

              {/* STORVEX_P05_REVIEW_PARITY_V1: same review design and order as Add Product */}
              <div className="svx-edit-summary svx-product-summary" aria-live="polite" aria-relevant="text">
                <SummaryRow label={meta.itemLabel} value={form.name || `Unnamed ${meta.itemLabelLower}`} />
                <SummaryRow label="SKU" value={generatedSku || cleanString(form.sku) || "Not assigned"} />
                <SummaryRow label="Category" value={displayCategory} />
                <SummaryRow label="Retail selling price" value={formatMoney(sellPrice || 0)} />
                <SummaryRow label="Current stock" value={formatPlain(qty)} tone={status.tone} />
                <SummaryRow label="Identification" value={trackSerial ? "By serial / IMEI" : "By quantity"} />
                <SummaryRow label="Images selected" value={String(imageFiles.length)} />
                <SummaryRow label="Branch" value={branchLabel(product)} />
              </div>

              <p className="svx-edit-photo-help">Photos are optional for internal inventory. Manage existing images and approvals in the Product images section above.</p>
            </section>

            <section className="svx-edit-save-card svx-product-save-card">
              <AsyncButton
                type="submit"
                loading={saving}
                loadingText="Saving changes..."
                className="svx-edit-primary"
              >
                <Save size={17} strokeWidth={2.4} />
                <span>Save changes</span>
              </AsyncButton>

              <button
                type="button"
                className="svx-edit-secondary"
                onClick={() => navigate(`/app/inventory/${id}`)}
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
