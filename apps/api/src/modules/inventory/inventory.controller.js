const prisma = require("../../config/database");
const {
  getDefaultCurrencyForMarket,
  getDefaultTimezoneForMarket,
} = require("../../config/markets");
const {
  invalidatePublicProductsCache,
} = require("../marketplace/marketplace.public.cache");
const {
  STORAGE_VISIBILITY,
  deleteObject,
} = require("../../lib/storage/objectStorage");
const {
  serializeOwnerProduct,
  serializeOwnerProductImage,
  serializeOwnerProductImages,
} = require("./inventory.productImageAccess.service");
const {
  resolveMarketplaceCategoryPath,
} = require("../marketplace/marketplace.catalogue");
const PDFDocument = require("pdfkit");
const ExcelJS = require("exceljs");

const INVENTORY_AUDIT_ACTIONS = {
  PRODUCT_CREATED: "PRODUCT_CREATED",
  PRODUCT_UPDATED: "PRODUCT_UPDATED",
  PRODUCT_DEACTIVATED: "PRODUCT_DEACTIVATED",
  PRODUCT_ACTIVATED: "PRODUCT_ACTIVATED",
};

const STOCK_ADJUSTMENT_REASON_OPTIONS = {
  RESTOCK: [
    "SUPPLIER_DELIVERY",
    "CUSTOMER_RETURN",
    "BRANCH_TRANSFER_RECEIVED",
    "OPENING_STOCK",
    "FOUND_STOCK",
    "OTHER",
  ],
  LOSS: [
    "DAMAGED",
    "MISSING",
    "STOLEN",
    "EXPIRED",
    "INTERNAL_USE",
    "RETURNED_UNSELLABLE",
    "OTHER",
  ],
  CORRECTION: [
    "PHYSICAL_COUNT",
    "PREVIOUS_ENTRY_ERROR",
    "MISSED_MOVEMENT",
    "DUPLICATE_MOVEMENT",
    "WRONG_BRANCH_ALLOCATION",
    "OTHER",
  ],
};

function getTenantId(req) {
  return req.user?.tenantId || null;
}

function getUserId(req) {
  return req.user?.userId || req.user?.id || null;
}

function cleanString(x) {
  const s = x == null ? "" : String(x).trim();
  return s || null;
}

function getActiveBranchId(req) {
  return (
    cleanString(req.user?.activeBranchId) ||
    cleanString(req.user?.branchId) ||
    cleanString(req.branchAccess?.activeBranchId) ||
    cleanString(req.branch?.id) ||
    null
  );
}

function canViewAllBranches(req) {
  return Boolean(req.user?.canViewAllBranches);
}

function getDbPermissions(req) {
  return Array.isArray(req.dbPermissions) ? req.dbPermissions : [];
}

function hasDbPermission(req, permissionKey) {
  return getDbPermissions(req).includes(permissionKey);
}

function toInt(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return NaN;
  return Math.floor(n);
}

function toMoney(x) {
  const n = typeof x === "string" ? Number(x.trim()) : Number(x);
  return Number.isFinite(n) ? n : NaN;
}

function cleanBool(x) {
  if (x == null) return null;
  const v = String(x).trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes") return true;
  if (v === "false" || v === "0" || v === "no") return false;
  return null;
}

function normalizeSort(x) {
  const v = String(x || "").trim().toLowerCase();
  return ["newest", "name", "stock_low", "stock_high"].includes(v) ? v : "newest";
}

function normalizeAdjustmentType(x) {
  const v = String(x || "").trim().toUpperCase();
  if (v === "RESTOCK" || v === "LOSS" || v === "CORRECTION") return v;
  return null;
}

function normalizeStockAdjustmentReason(type, value) {
  const normalizedType =
    normalizeAdjustmentType(type);

  const normalizedReason =
    String(value || "")
      .trim()
      .toUpperCase();

  const allowedReasons =
    STOCK_ADJUSTMENT_REASON_OPTIONS[
      normalizedType
    ] || [];

  return allowedReasons.includes(
    normalizedReason,
  )
    ? normalizedReason
    : null;
}

function parseDateKey(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const probe = new Date(Date.UTC(year, month - 1, day));

  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  return `${match[1]}-${match[2]}-${match[3]}`;
}

function isoDate(d) {
  return new Date(d).toISOString().slice(0, 10);
}

function validTimezone(value) {
  const timezone = cleanString(value);
  if (!timezone) return null;

  try {
    new Intl.DateTimeFormat("en", {
      timeZone: timezone,
    }).format(new Date());

    return timezone;
  } catch {
    return null;
  }
}

function tenantTimezone(tenant) {
  const stored = validTimezone(tenant?.timezone);
  if (stored) return stored;

  const countryCode = cleanString(tenant?.countryCode);

  if (!countryCode) {
    throw new Error("Tenant timezone and country are unavailable");
  }

  return getDefaultTimezoneForMarket(countryCode);
}

function tenantCurrencyCode(tenant) {
  const stored = String(tenant?.currencyCode || "")
    .trim()
    .toUpperCase();

  if (/^[A-Z]{3}$/.test(stored)) {
    return stored;
  }

  const countryCode = cleanString(tenant?.countryCode);

  if (!countryCode) {
    throw new Error("Tenant currency and country are unavailable");
  }

  return getDefaultCurrencyForMarket(countryCode);
}

function formatMoneyValue(value, currencyCode) {
  const amount = Number(value || 0);
  const safe = Number.isFinite(amount) ? amount : 0;

  return `${currencyCode} ${new Intl.NumberFormat("en", {
    maximumFractionDigits: 0,
  }).format(safe)}`;
}

function calendarPartsInTimezone(value, timezone) {
  const date = value instanceof Date ? value : new Date(value);

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );

  return values;
}

function dateKeyInTimezone(value, timezone) {
  const parts = calendarPartsInTimezone(value, timezone);

  return [
    String(parts.year).padStart(4, "0"),
    String(parts.month).padStart(2, "0"),
    String(parts.day).padStart(2, "0"),
  ].join("-");
}

function shiftDateKey(value, days) {
  const key = parseDateKey(value);
  if (!key) return null;

  const [year, month, day] = key.split("-").map(Number);
  const shifted = new Date(
    Date.UTC(year, month - 1, day + Number(days || 0)),
  );

  return shifted.toISOString().slice(0, 10);
}

function zonedDateBoundary(dateKey, timezone, endOfDay = false) {
  const key = parseDateKey(dateKey);
  if (!key) return null;

  const [year, month, day] = key.split("-").map(Number);

  const target = {
    year,
    month,
    day,
    hour: endOfDay ? 23 : 0,
    minute: endOfDay ? 59 : 0,
    second: endOfDay ? 59 : 0,
    millisecond: endOfDay ? 999 : 0,
  };

  const desiredAsUtc = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
    target.second,
    target.millisecond,
  );

  let guess = new Date(desiredAsUtc);

  for (let i = 0; i < 4; i += 1) {
    const shown = calendarPartsInTimezone(
      guess,
      timezone,
    );

    const shownAsUtc = Date.UTC(
      shown.year,
      shown.month - 1,
      shown.day,
      shown.hour,
      shown.minute,
      shown.second,
      target.millisecond,
    );

    const correction =
      desiredAsUtc - shownAsUtc;

    if (correction === 0) break;

    guess = new Date(
      guess.getTime() + correction,
    );
  }

  return guess;
}

function tenantDateRange({ from, to, tenant, now = new Date() }) {
  const timezone = tenantTimezone(tenant);
  const today = dateKeyInTimezone(now, timezone);

  const fromKey =
    parseDateKey(from) ||
    shiftDateKey(today, -7);

  const toKey =
    parseDateKey(to) ||
    today;

  return {
    timezone,
    fromKey,
    toKey,
    start: zonedDateBoundary(
      fromKey,
      timezone,
      false,
    ),
    end: zonedDateBoundary(
      toKey,
      timezone,
      true,
    ),
  };
}

function formatTenantDateTime(value, timezone) {
  if (!value) return "";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(date);
}

function normalizeCategoryValue(x) {
  return cleanString(x);
}

function normalizeSubcategoryValue(x) {
  return cleanString(x);
}

function normalizeBarcode(x) {
  const raw = cleanString(x);
  if (!raw) return null;
  return raw.replace(/\s+/g, "");
}

function parseMinStockLevel(x) {
  if (x == null || x === "") return null;
  const n = toInt(x);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}


const BUSINESS_CATEGORY_OPTIONS = [
  "ELECTRONICS",
  "HARDWARE",
  "HOME_KITCHEN",
  "LIGHTING",
  "SPARE_PARTS",
];

function normalizeBusinessCategory(value) {
  const raw = String(value || "").trim().toUpperCase();

  if (!raw) return null;

  if (
    [
      "ELECTRONICS",
      "ELECTRONICS_RETAIL",
      "PHONE_SHOP",
      "LAPTOP_SHOP",
      "ACCESSORIES_SHOP",
      "REPAIR_SHOP",
      "MIXED_ELECTRONICS",
    ].includes(raw)
  ) {
    return "ELECTRONICS";
  }

  if (raw === "HARDWARE" || raw === "QUINCAILLERIE") return "HARDWARE";
  if (raw === "HOME_KITCHEN" || raw === "HOME_AND_KITCHEN") return "HOME_KITCHEN";
  if (raw === "LIGHTING" || raw === "LIGHTING_BUSINESS") return "LIGHTING";
  if (raw === "SPARE_PARTS" || raw === "SPARE_PARTS_BUSINESS") return "SPARE_PARTS";

  return BUSINESS_CATEGORY_OPTIONS.includes(raw) ? raw : null;
}

function normalizePlainObject(value) {
  if (value == null) return null;

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
      return null;
    } catch {
      return null;
    }
  }

  if (typeof value === "object" && !Array.isArray(value)) return value;

  return null;
}

function slugify(value) {
  const base = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return base || null;
}

const MARKETPLACE_SLUG_FIELDS = [
  "listingSlug",
  "marketplaceSlug",
  "slug",
];

function explicitMarketplaceSlugValue(body = {}) {
  for (const field of MARKETPLACE_SLUG_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      return { explicit: true, value: body[field] };
    }
  }

  return { explicit: false, value: null };
}

function resolveMarketplaceListingSlug({ body = {}, product, title }) {
  const suffix = String(product?.id || "").slice(0, 6).toLowerCase();

  if (!suffix) {
    const error = new Error("Product ID is required to generate a Marketplace slug");
    error.code = "INVALID_MARKETPLACE_SLUG";
    throw error;
  }

  const requested = explicitMarketplaceSlugValue(body);

  if (!requested.explicit && product?.marketplaceSlug) {
    return product.marketplaceSlug;
  }

  const base = slugify(requested.explicit ? requested.value : title);

  if (!base) {
    const error = new Error(
      requested.explicit
        ? "Listing slug must contain letters or numbers"
        : "Listing title must contain letters or numbers",
    );
    error.code = "INVALID_MARKETPLACE_SLUG";
    throw error;
  }

  const ownSuffix = `-${suffix}`;
  return base.endsWith(ownSuffix) ? base : `${base}${ownSuffix}`;
}

function isMarketplaceSlugUniqueConflict(error) {
  if (error?.code !== "P2002") return false;

  const rawTarget = error?.meta?.target;
  const targets = (Array.isArray(rawTarget) ? rawTarget : [rawTarget])
    .filter((target) => target != null)
    .map((target) => String(target).toLowerCase());

  if (targets.length === 2) {
    const fields = new Set(targets);
    return fields.size === 2 &&
      fields.has("tenantid") &&
      fields.has("marketplaceslug");
  }

  if (targets.length !== 1) return false;

  return targets[0].includes("tenantid") &&
    targets[0].includes("marketplaceslug");
}

function skuToken(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/['"]/g, "")
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildSkuBase({ brand, category, name }) {
  const parts = [
    skuToken(brand).slice(0, 10),
    skuToken(category).slice(0, 10),
    skuToken(name).slice(0, 18),
  ].filter(Boolean);

  const base = parts.join("-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
  return base || `PRD-${Date.now().toString(36).toUpperCase()}`;
}

async function generateUniqueSku(tx, { tenantId, name, brand, category }) {
  const base = buildSkuBase({ name, brand, category }).slice(0, 42);
  const count = await tx.product.count({
    where: {
      tenantId,
      sku: {
        startsWith: base,
        mode: "insensitive",
      },
    },
  });

  if (count <= 0) return base;
  return `${base}-${String(count + 1).padStart(2, "0")}`.slice(0, 64);
}

async function getTenantBusinessCategory(tenantId) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { shopType: true },
  });

  return normalizeBusinessCategory(tenant?.shopType); // STORVEX_P05_ONBOARDING_CATEGORY_LOCK_V1 — fail closed when onboarding category is missing
}

async function ensureProductForTenant(tenantId, productId, select = null) {
  const product = await prisma.product.findFirst({
    where: { id: productId, tenantId },
    select: select || productSelect(),
  });

  if (!product) {
    const e = new Error("PRODUCT_NOT_FOUND");
    e.code = "PRODUCT_NOT_FOUND";
    throw e;
  }

  return product;
}

function normalizeImageInput(body = {}) {
  const url = cleanString(body.url || body.publicUrl || body.imageUrl);
  if (!url) {
    const e = new Error("IMAGE_URL_REQUIRED");
    e.code = "IMAGE_URL_REQUIRED";
    throw e;
  }

  return {
    url,
    key: cleanString(body.key || body.objectKey),
    altText: cleanString(body.altText),
    sortOrder: Number.isFinite(toInt(body.sortOrder)) ? toInt(body.sortOrder) : 0,
    isPrimary: cleanBool(body.isPrimary) === true,
  };
}

const MARKETPLACE_SALE_FIELDS = [
  "listingSalePrice",
  "listingSaleStartsAt",
  "listingSaleEndsAt",
  "marketplaceSalePrice",
  "marketplaceSaleStartsAt",
  "marketplaceSaleEndsAt",
];

function requestContainsMarketplaceSaleFields(body) {
  const source =
    body && typeof body === "object"
      ? body
      : {};

  return MARKETPLACE_SALE_FIELDS.some((field) =>
    Object.prototype.hasOwnProperty.call(
      source,
      field,
    ),
  );
}

function requireOwnerForMarketplaceSale(req, res) {
  if (!requestContainsMarketplaceSaleFields(req.body)) {
    return true;
  }

  const role = String(
    req.user?.role || "",
  )
    .trim()
    .toUpperCase();

  if (role === "OWNER") {
    return true;
  }

  res.status(403).json({
    message:
      "Only the business owner can manage Marketplace sales.",
    code: "OWNER_REQUIRED_FOR_MARKETPLACE_SALE",
  });

  return false;
}

// STORVEX_P05_LISTING_OWNER_ONLY_V1: Listing lifecycle actions always require
// the owning business role, even when no sale-price fields are submitted.
function requireMarketplaceListingOwner(req, res) {
  const role = String(req.user?.role || "").trim().toUpperCase();
  if (role === "OWNER") return true;
  res.status(403).json({
    message: "Only the business owner can manage Marketplace listings.",
    code: "OWNER_REQUIRED_FOR_MARKETPLACE_LISTING",
  });
  return false;
}

function normalizeListingInput(body = {}, product = null, businessCategory = null) {
  const title = cleanString(body.listingTitle || body.marketplaceTitle || body.title || product?.marketplaceTitle || product?.name);
  const description = cleanString(
    body.listingDescription || body.marketplaceDescription || body.description || product?.marketplaceDescription
  );

  const rawPrice =
    body.listingPrice != null || body.marketplacePrice != null
      ? body.listingPrice ?? body.marketplacePrice
      : body.price != null
        ? body.price
        : product?.marketplacePrice != null
          ? product.marketplacePrice
          : product?.sellPrice;

  const price = toMoney(rawPrice);

  const hasListingSalePrice =
    Object.prototype.hasOwnProperty.call(
      body,
      "listingSalePrice",
    );

  const hasMarketplaceSalePrice =
    Object.prototype.hasOwnProperty.call(
      body,
      "marketplaceSalePrice",
    );

  const rawSalePrice = hasListingSalePrice
    ? body.listingSalePrice
    : hasMarketplaceSalePrice
      ? body.marketplaceSalePrice
      : product?.marketplaceSalePrice;

  const salePrice =
    rawSalePrice === null ||
    rawSalePrice === undefined ||
    rawSalePrice === ""
      ? null
      : toMoney(rawSalePrice);

  const hasListingSaleStartsAt =
    Object.prototype.hasOwnProperty.call(
      body,
      "listingSaleStartsAt",
    );

  const hasMarketplaceSaleStartsAt =
    Object.prototype.hasOwnProperty.call(
      body,
      "marketplaceSaleStartsAt",
    );

  const hasListingSaleEndsAt =
    Object.prototype.hasOwnProperty.call(
      body,
      "listingSaleEndsAt",
    );

  const hasMarketplaceSaleEndsAt =
    Object.prototype.hasOwnProperty.call(
      body,
      "marketplaceSaleEndsAt",
    );

  const rawSaleStartsAt = hasListingSaleStartsAt
    ? body.listingSaleStartsAt
    : hasMarketplaceSaleStartsAt
      ? body.marketplaceSaleStartsAt
      : product?.marketplaceSaleStartsAt ?? null;

  const rawSaleEndsAt = hasListingSaleEndsAt
    ? body.listingSaleEndsAt
    : hasMarketplaceSaleEndsAt
      ? body.marketplaceSaleEndsAt
      : product?.marketplaceSaleEndsAt ?? null;

  const saleStartsAt = rawSaleStartsAt
    ? new Date(rawSaleStartsAt)
    : null;

  const saleEndsAt = rawSaleEndsAt
    ? new Date(rawSaleEndsAt)
    : null;

  const attributes =
    normalizePlainObject(
      body.listingAttributes ||
        body.marketplaceAttributes ||
        body.attributes,
    ) ||
    normalizePlainObject(
      product?.marketplaceAttributes,
    ) ||
    {};

  // STORVEX_P05_ONBOARDING_CATEGORY_LOCK_V1: Never trust a browser-supplied
  // top-level category, nor a stale listing/product category.
  const categoryInput = businessCategory;

  const subcategoryInput =
    cleanString(
      body.listingSubcategory ||
        body.marketplaceSubcategory ||
        body.publicSubcategory ||
        product?.marketplaceSubcategory,
    ) ||
    cleanString(attributes.subcategory) ||
    cleanString(product?.subcategory) ||
    null;

  const leafCategoryInput =
    cleanString(
      body.listingLeafCategory ||
        body.marketplaceLeafCategory ||
        body.publicLeafCategory ||
        body.subSubcategory ||
        product?.marketplaceLeafCategory,
    ) ||
    cleanString(attributes.leafCategory) ||
    cleanString(attributes.subSubcategory) ||
    cleanString(product?.subcategoryOther) ||
    null;

  const categoryPath =
    resolveMarketplaceCategoryPath({
      category: categoryInput,
      subcategory: subcategoryInput,
      leafCategory: leafCategoryInput,
      attributes,
    });

  return {
    marketplaceTitle: title,
    marketplaceDescription: description,
    marketplacePrice:
      Number.isFinite(price) ? price : NaN,
    marketplaceSalePrice:
      salePrice === null
        ? null
        : Number.isFinite(salePrice)
          ? salePrice
          : NaN,
    marketplaceSaleStartsAt:
      saleStartsAt &&
      !Number.isNaN(saleStartsAt.getTime())
        ? saleStartsAt
        : null,
    marketplaceSaleEndsAt:
      saleEndsAt &&
      !Number.isNaN(saleEndsAt.getTime())
        ? saleEndsAt
        : null,
    marketplaceCategory:
      categoryPath?.categorySlug ||
      categoryInput,
    marketplaceSubcategory:
      categoryPath?.subcategorySlug ||
      null,
    marketplaceLeafCategory:
      categoryPath?.leafCategorySlug ||
      null,
    marketplaceCategoryPath:
      categoryPath,
    marketplaceAttributes: {
      ...attributes,
      businessCategory,
      category:
        categoryPath?.categoryLabel ||
        categoryInput,
      categorySlug:
        categoryPath?.categorySlug ||
        null,
      subcategory:
        categoryPath?.subcategoryLabel ||
        subcategoryInput,
      subcategorySlug:
        categoryPath?.subcategorySlug ||
        null,
      leafCategory:
        categoryPath?.leafCategoryLabel ||
        leafCategoryInput,
      leafCategorySlug:
        categoryPath?.leafCategorySlug ||
        null,
      subSubcategory:
        categoryPath?.leafCategoryLabel ||
        leafCategoryInput,
    },
  };
}

function listingValidationErrors({
  product,
  approvedImageCount,
  listing,
}) {
  const errors = [];

  if (!product?.isActive) {
    errors.push("Product must be active before publishing");
  }

  if (!approvedImageCount) {
    errors.push(
      "Approve at least one cleaned product image before publishing",
    );
  }

  if (!listing.marketplaceTitle) {
    errors.push("Listing product name is required");
  }

  if (!listing.marketplaceDescription) {
    errors.push("Listing description is required");
  }

  if (
    !Number.isFinite(listing.marketplacePrice) ||
    listing.marketplacePrice < 0
  ) {
    errors.push("Listing price must be 0 or more");
  }

  if (!listing.marketplaceCategory) {
    errors.push("Listing category is required");
  } else if (!listing.marketplaceCategoryPath) {
    errors.push(
      "Choose a valid Storvex Marketplace category",
    );
  }

  if (
    listing.marketplaceSalePrice !== null &&
    (
      !Number.isFinite(
        listing.marketplaceSalePrice,
      ) ||
      listing.marketplaceSalePrice < 0
    )
  ) {
    errors.push("Sale price must be 0 or more");
  }

  if (
    Number.isFinite(
      listing.marketplaceSalePrice,
    ) &&
    listing.marketplaceSalePrice >=
      listing.marketplacePrice
  ) {
    errors.push(
      "Sale price must be lower than the normal Marketplace price",
    );
  }

  if (
    listing.marketplaceSaleStartsAt &&
    listing.marketplaceSaleEndsAt &&
    listing.marketplaceSaleEndsAt <=
      listing.marketplaceSaleStartsAt
  ) {
    errors.push(
      "Sale end must be after the sale start",
    );
  }

  return errors;
}

function productSelect() {
  return {
    id: true,
    name: true,
    sku: true,
    serial: true,
    barcode: true,
    category: true,
    subcategory: true,
    subcategoryOther: true,
    brand: true,
    notes: true,
    minStockLevel: true,
    costPrice: true,
    sellPrice: true,
    stockQty: true,
    isActive: true,
    createdAt: true,

    categoryAttributes: true,
    marketplaceStatus: true,
    marketplaceTitle: true,
    marketplaceDescription: true,
    marketplacePrice: true,
    marketplaceSalePrice: true,
    marketplaceSaleStartsAt: true,
    marketplaceSaleEndsAt: true,
    marketplaceCategory: true,
    marketplaceSubcategory: true,
    marketplaceLeafCategory: true,
    marketplaceAttributes: true,
    marketplaceSlug: true,
    marketplacePublishedAt: true,
    marketplaceUnpublishedAt: true,

    images: {
      orderBy: [
        { isPrimary: "desc" },
        { sortOrder: "asc" },
        { createdAt: "asc" },
      ],
      select: {
        id: true,
        key: true,
        url: true,
        altText: true,
        sortOrder: true,
        isPrimary: true,
        imageType: true,
        isMarketplaceApproved: true,
        width: true,
        height: true,
        thumbnailUrl: true,
        thumbnailWidth: true,
        thumbnailHeight: true,
        createdAt: true,
      },
    },
  };
}



function withListingAliases(product) {
  if (!product || typeof product !== "object") return product;

  if (Array.isArray(product)) {
    return product.map((item) => withListingAliases(item));
  }

  return {
    ...product,
    listingStatus: product.marketplaceStatus || null,
    listingTitle: product.marketplaceTitle || null,
    listingDescription: product.marketplaceDescription || null,
    listingPrice:
      product.marketplacePrice ?? null,
    listingSalePrice:
      product.marketplaceSalePrice ?? null,
    listingSaleStartsAt:
      product.marketplaceSaleStartsAt ?? null,
    listingSaleEndsAt:
      product.marketplaceSaleEndsAt ?? null,
    listingCategory:
      product.marketplaceCategory || null,
    listingSubcategory:
      product.marketplaceSubcategory || null,
    listingLeafCategory:
      product.marketplaceLeafCategory || null,
    listingAttributes:
      product.marketplaceAttributes || null,
    listingSlug: product.marketplaceSlug || null,
    listingPublishedAt: product.marketplacePublishedAt || null,
    listingUnpublishedAt: product.marketplaceUnpublishedAt || null,
  };
}


// STORVEX_S06_REQUIRED_INVENTORY_AUDIT
async function writeAuditLog(tx, { tenantId, userId, branchId, entity, entityId, action, metadata, required = false }) {
  try {
    if (!Object.values(INVENTORY_AUDIT_ACTIONS).includes(action)) {
      if (required) {
        throw new Error("REQUIRED_INVENTORY_AUDIT_ACTION_UNSUPPORTED");
      }
      return;
    }

    if (required && (!tenantId || !userId || !entityId || !entity)) {
      throw new Error("REQUIRED_INVENTORY_AUDIT_IDENTITY_MISSING");
    }

    const audit = await tx.auditLog.create({
      data: {
        tenantId,
        userId: userId || null,
        branchId: branchId || null,
        entity,
        entityId: entityId || null,
        action,
        metadata: metadata || null,
      },
    });

    if (required && !audit?.id) {
      throw new Error("REQUIRED_INVENTORY_AUDIT_RECORD_MISSING");
    }

    return audit;
  } catch (err) {
    if (required) throw err;

    console.error("writeAuditLog error:", err);
  }
}

async function ensureUniqueProductFields({
  tx,
  tenantId,
  id = null,
  serial = null,
  barcode = null,
  sku = null,
}) {
  if (serial) {
    const existingSerial = await tx.product.findFirst({
      where: {
        tenantId,
        serial,
        ...(id ? { NOT: { id } } : {}),
      },
      select: { id: true },
    });

    if (existingSerial) {
      const e = new Error("SERIAL_EXISTS");
      e.code = "SERIAL_EXISTS";
      throw e;
    }
  }

  if (barcode) {
    const existingBarcode = await tx.product.findFirst({
      where: {
        tenantId,
        barcode,
        ...(id ? { NOT: { id } } : {}),
      },
      select: { id: true },
    });

    if (existingBarcode) {
      const e = new Error("BARCODE_EXISTS");
      e.code = "BARCODE_EXISTS";
      throw e;
    }
  }

  if (sku) {
    const existingSku = await tx.product.findFirst({
      where: {
        tenantId,
        sku,
        ...(id ? { NOT: { id } } : {}),
      },
      select: { id: true },
    });

    if (existingSku) {
      const e = new Error("SKU_EXISTS");
      e.code = "SKU_EXISTS";
      throw e;
    }
  }
}

function normalizeProductInput(body, { isCreate = false } = {}) {
  const data = {};

  if (isCreate || body.name != null) {
    const name = cleanString(body.name);
    if (!name) {
      const e = new Error("NAME_REQUIRED");
      e.code = "NAME_REQUIRED";
      throw e;
    }
    data.name = name;
  }

  if (isCreate || body.sku != null) data.sku = cleanString(body.sku);
  if (isCreate || body.serial != null) data.serial = cleanString(body.serial);
  if (isCreate || body.barcode != null) data.barcode = normalizeBarcode(body.barcode);

  if (isCreate || body.category != null) data.category = normalizeCategoryValue(body.category);
  if (isCreate || body.subcategory != null) data.subcategory = normalizeSubcategoryValue(body.subcategory);
  if (isCreate || body.subcategoryOther != null) data.subcategoryOther = cleanString(body.subcategoryOther);
  if (isCreate || body.brand != null) data.brand = cleanString(body.brand);
  // STORVEX_P05_DESCRIPTION_PERSISTENCE
  if (body.notes != null) data.notes = cleanString(body.notes);

  if (isCreate || body.minStockLevel != null) {
    const minStockLevel = parseMinStockLevel(body.minStockLevel);
    if (!Number.isFinite(minStockLevel) && minStockLevel !== null) {
      const e = new Error("INVALID_MIN_STOCK");
      e.code = "INVALID_MIN_STOCK";
      throw e;
    }
    data.minStockLevel = minStockLevel;
  }

  if (isCreate || body.costPrice != null) {
    const costPrice = toMoney(body.costPrice);
    if (!Number.isFinite(costPrice) || costPrice < 0) {
      const e = new Error("INVALID_COST_PRICE");
      e.code = "INVALID_COST_PRICE";
      throw e;
    }
    data.costPrice = costPrice;
  }

  if (isCreate || body.sellPrice != null) {
    const sellPrice = toMoney(body.sellPrice);
    if (!Number.isFinite(sellPrice) || sellPrice < 0) {
      const e = new Error("INVALID_SELL_PRICE");
      e.code = "INVALID_SELL_PRICE";
      throw e;
    }
    data.sellPrice = sellPrice;
  }

  if (isCreate) {
    const stockQty = toInt(body.stockQty);
    if (!Number.isFinite(stockQty) || stockQty < 0) {
      const e = new Error("INVALID_STOCK_QTY");
      e.code = "INVALID_STOCK_QTY";
      throw e;
    }
    data.stockQty = stockQty;
  } else if (body.stockQty != null) {
    const e = new Error("STOCK_QTY_FORBIDDEN");
    e.code = "STOCK_QTY_FORBIDDEN";
    throw e;
  }

  if (data.category && String(data.category) !== "Accessories") {
    data.subcategory = null;
    data.subcategoryOther = null;
  }

  if (body.categoryAttributes != null) {
    data.categoryAttributes = normalizePlainObject(body.categoryAttributes);
  }

  if (data.subcategory && data.subcategory !== "Other") {
    data.subcategoryOther = null;
  }

  return data;
}

function buildProductWhere(req) {
  const tenantId = getTenantId(req);
  const q = cleanString(req.query.q);
  const activeParam = cleanBool(req.query.active);
  const isActive = activeParam == null ? true : activeParam;
  const category = cleanString(req.query.category);
  const subcategory = cleanString(req.query.subcategory);
  const brand = cleanString(req.query.brand);

  const where = { tenantId, isActive };

  if (q) {
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { sku: { contains: q, mode: "insensitive" } },
      { serial: { contains: q, mode: "insensitive" } },
      { barcode: { contains: q, mode: "insensitive" } },
      { brand: { contains: q, mode: "insensitive" } },
      { category: { contains: q, mode: "insensitive" } },
      { subcategory: { contains: q, mode: "insensitive" } },
      { subcategoryOther: { contains: q, mode: "insensitive" } },
    ];
  }

  if (category) where.category = { equals: category, mode: "insensitive" };
  if (subcategory) where.subcategory = { equals: subcategory, mode: "insensitive" };
  if (brand) where.brand = { equals: brand, mode: "insensitive" };

  return where;
}

function buildProductOrderBy(sort) {
  let orderBy = [{ createdAt: "desc" }];
  if (sort === "name") orderBy = [{ name: "asc" }, { createdAt: "desc" }];
  if (sort === "stock_low") orderBy = [{ stockQty: "asc" }, { createdAt: "desc" }];
  if (sort === "stock_high") orderBy = [{ stockQty: "desc" }, { createdAt: "desc" }];
  return orderBy;
}

function sortByEffectiveStock(products, sort) {
  if (sort !== "stock_low" && sort !== "stock_high") return products;

  return [...products].sort((a, b) => {
    const aq = Number(a.effectiveStockQty || 0);
    const bq = Number(b.effectiveStockQty || 0);

    if (sort === "stock_low") return aq - bq || String(a.name || "").localeCompare(String(b.name || ""));
    return bq - aq || String(a.name || "").localeCompare(String(b.name || ""));
  });
}

function categoryText(p) {
  const parts = [];
  if (p.category) parts.push(p.category);

  if (p.category === "Accessories") {
    if (p.subcategory === "Other") parts.push(p.subcategoryOther || "Other");
    else if (p.subcategory) parts.push(p.subcategory);
  }

  return parts.length ? parts.join(" • ") : "—";
}

function stockThresholdForProduct(product, fallbackThreshold) {
  const min =
    Number.isFinite(Number(product?.minStockLevel)) && Number(product?.minStockLevel) >= 0
      ? Number(product.minStockLevel)
      : null;

  return min != null ? min : fallbackThreshold;
}

function makeWorkbookHeaderRow(ws, headers) {
  ws.addRow(headers);
  const row = ws.getRow(1);
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.alignment = { vertical: "middle", horizontal: "center" };
  row.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0F172A" },
  };
  row.height = 22;
}

function autosizeWorksheet(ws, min = 12, max = 36) {
  ws.columns.forEach((column) => {
    let longest = min;

    column.eachCell({ includeEmpty: true }, (cell) => {
      const value = cell.value == null ? "" : String(cell.value);
      longest = Math.max(longest, value.length + 2);
    });

    column.width = Math.min(Math.max(longest, min), max);
  });
}

function styleDataRows(ws) {
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;

    row.alignment = { vertical: "middle" };

    row.eachCell((cell) => {
      cell.border = {
        top: { style: "thin", color: { argb: "FFE2E8F0" } },
        left: { style: "thin", color: { argb: "FFE2E8F0" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        right: { style: "thin", color: { argb: "FFE2E8F0" } },
      };
    });
  });
}

function buildStockAdjustmentNote({ type, lossReason, note }) {
  const cleanNote = cleanString(note);

  if (type !== "LOSS") return cleanNote;
  if (!lossReason) return cleanNote;
  if (cleanNote) return `Reason: ${lossReason}\n${cleanNote}`;

  return `Reason: ${lossReason}`;
}

function resolveInventoryScope(req) {
  const requestedBranchId =
    cleanString(req.query?.branchId) ||
    cleanString(req.headers["x-branch-id"]) ||
    null;

  const allBranchesRequested =
    String(req.query?.allBranches || "")
      .trim()
      .toLowerCase() === "true";

  const allowedBranchIds = Array.isArray(req.user?.allowedBranchIds)
    ? req.user.allowedBranchIds
    : [];

  if (allBranchesRequested) {
    if (!canViewAllBranches(req)) {
      const e = new Error("BRANCH_ACCESS_DENIED");
      e.code = "BRANCH_ACCESS_DENIED";
      throw e;
    }

    return {
      mode: "ALL_BRANCHES",
      branchId: null,
      allowedBranchIds,
    };
  }

  if (requestedBranchId) {
    if (!canViewAllBranches(req) && allowedBranchIds.length > 0 && !allowedBranchIds.includes(requestedBranchId)) {
      const e = new Error("BRANCH_ACCESS_DENIED");
      e.code = "BRANCH_ACCESS_DENIED";
      throw e;
    }

    return {
      mode: "SINGLE_BRANCH",
      branchId: requestedBranchId,
      allowedBranchIds,
    };
  }

  return {
    mode: "SINGLE_BRANCH",
    branchId: getActiveBranchId(req),
    allowedBranchIds,
  };
}

async function ensureWritableBranchAccessOrThrow(req) {
  const tenantId = getTenantId(req);
  const branchId = getActiveBranchId(req);

  if (!tenantId || !branchId) {
    const e = new Error("BRANCH_REQUIRED");
    e.code = "BRANCH_REQUIRED";
    throw e;
  }

  const allowedBranchIds = Array.isArray(req.user?.allowedBranchIds)
    ? req.user.allowedBranchIds
    : [];

  if (!canViewAllBranches(req) && allowedBranchIds.length > 0 && !allowedBranchIds.includes(branchId)) {
    const e = new Error("BRANCH_ACCESS_DENIED");
    e.code = "BRANCH_ACCESS_DENIED";
    throw e;
  }

  if (req.user?.canOperateInActiveBranch === false) {
    const e = new Error("BRANCH_OPERATION_DENIED");
    e.code = "BRANCH_OPERATION_DENIED";
    throw e;
  }

  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      tenantId,
      status: {
        in: ["ACTIVE", "CLOSED"],
      },
    },
    select: {
      id: true,
      tenantId: true,
      name: true,
      code: true,
      status: true,
      isMain: true,
    },
  });

  if (!branch) {
    const e = new Error("BRANCH_NOT_FOUND");
    e.code = "BRANCH_NOT_FOUND";
    throw e;
  }

  if (branch.status !== "ACTIVE") {
    const e = new Error("BRANCH_NOT_ACTIVE");
    e.code = "BRANCH_NOT_ACTIVE";
    throw e;
  }

  return branch;
}

async function getBranchInventoryMap(tenantId, branchId, productIds) {
  if (!branchId || !Array.isArray(productIds) || productIds.length === 0) {
    return new Map();
  }

  if (!prisma.branchInventory || typeof prisma.branchInventory.findMany !== "function") {
    return new Map();
  }

  const rows = await prisma.branchInventory.findMany({
    where: {
      tenantId,
      branchId,
      productId: { in: productIds },
    },
    select: {
      productId: true,
      qtyOnHand: true,
      qtyReserved: true,
      branchId: true,
    },
  });

  return new Map(
    rows.map((row) => [
      row.productId,
      {
        branchId: row.branchId,
        qtyOnHand: Number(row.qtyOnHand || 0),
        qtyReserved: Number(row.qtyReserved || 0),
      },
    ]),
  );
}

function attachBranchStock(products, branchMap, branchId) {
  return products.map((p) => {
    const branchRow = branchMap.get(p.id) || null;

    /*
      Inventory truth:
      - in a single branch view, missing BranchInventory means this branch has 0 sellable stock.
      - in all-branches view, Product.stockQty is the synced tenant-wide total.
    */
    const branchQty = branchId ? Number(branchRow?.qtyOnHand || 0) : null;
    const reservedQty = branchId ? Number(branchRow?.qtyReserved || 0) : null;
    const effectiveQty = branchId ? branchQty : Number(p.stockQty || 0);

    return {
      ...p,
      branchId: branchId || null,
      branchStockQty: branchQty,
      branchReservedQty: reservedQty,
      effectiveStockQty: effectiveQty,
    };
  });
}

function filterProductsByScopeStock(products, { lowStock, outOfStock, inStock, threshold }) {
  return products.filter((p) => {
    const qty = Number(p.effectiveStockQty || 0);

    if (outOfStock) return qty === 0;
    if (inStock) return qty > 0;
    if (!lowStock) return true;

    const thresholdToUse = stockThresholdForProduct(p, threshold);
    return qty > 0 && qty <= thresholdToUse;
  });
}

async function createOrSetBranchInventoryIfPossible(tx, { tenantId, branchId, productId, qtyOnHand }) {
  if (!branchId || !tx.branchInventory || typeof tx.branchInventory.findFirst !== "function") {
    return null;
  }

  const existing = await tx.branchInventory.findFirst({
    where: { tenantId, branchId, productId },
    select: { id: true },
  });

  if (existing) {
    return tx.branchInventory.update({
      where: { id: existing.id },
      data: {
        qtyOnHand,
        updatedAt: new Date(),
      },
    });
  }

  return tx.branchInventory.create({
    data: {
      tenantId,
      branchId,
      productId,
      qtyOnHand,
      qtyReserved: 0,
    },
  });
}

async function getOrCreateBranchInventoryTx(tx, { tenantId, branchId, productId }) {
  if (!branchId || !tx.branchInventory || typeof tx.branchInventory.findFirst !== "function") {
    return null;
  }

  const existing = await tx.branchInventory.findFirst({
    where: { tenantId, branchId, productId },
    select: {
      id: true,
      qtyOnHand: true,
      qtyReserved: true,
    },
  });

  if (existing) return existing;

  return tx.branchInventory.create({
    data: {
      tenantId,
      branchId,
      productId,
      qtyOnHand: 0,
      qtyReserved: 0,
    },
    select: {
      id: true,
      qtyOnHand: true,
      qtyReserved: true,
    },
  });
}

async function syncProductTotalStockFromBranchesTx(tx, { tenantId, productId }) {
  if (!tx.branchInventory || typeof tx.branchInventory.aggregate !== "function") {
    return null;
  }

  const aggregate = await tx.branchInventory.aggregate({
    where: {
      tenantId,
      productId,
    },
    _sum: {
      qtyOnHand: true,
    },
  });

  const totalQty = Number(aggregate?._sum?.qtyOnHand || 0);

  await tx.product.update({
    where: { id: productId },
    data: {
      stockQty: totalQty,
    },
  });

  return totalQty;
}

function handleBranchError(res, err) {
  const code = err?.code;
  const msg = String(err?.message || "");

  if (code === "BRANCH_REQUIRED" || msg === "BRANCH_REQUIRED") {
    return res.status(400).json({ message: "No active branch selected", code: "BRANCH_REQUIRED" });
  }
  if (code === "BRANCH_ACCESS_DENIED" || msg === "BRANCH_ACCESS_DENIED") {
    return res.status(403).json({ message: "Branch access denied", code: "BRANCH_ACCESS_DENIED" });
  }
  if (code === "BRANCH_OPERATION_DENIED" || msg === "BRANCH_OPERATION_DENIED") {
    return res.status(403).json({
      message: "You cannot operate in this branch",
      code: "BRANCH_OPERATION_DENIED",
    });
  }
  if (code === "BRANCH_NOT_FOUND" || msg === "BRANCH_NOT_FOUND") {
    return res.status(404).json({ message: "Branch not found", code: "BRANCH_NOT_FOUND" });
  }
  if (code === "BRANCH_NOT_ACTIVE" || msg === "BRANCH_NOT_ACTIVE") {
    return res.status(409).json({ message: "Selected branch is not active", code: "BRANCH_NOT_ACTIVE" });
  }

  return null;
}

// STORVEX_P05_TENANT_CATEGORY_REUSE_V1
async function getProductCategories(req, res) {
  const tenantId = getTenantId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  try {
    const rows = await prisma.product.findMany({
      where: { tenantId, category: { not: null } },
      select: { category: true },
      distinct: ["category"],
    });

    const names = new Map();
    for (const row of rows) {
      const value = cleanString(row.category);
      if (!value || value.toLowerCase() === "other") continue;
      const key = value.replace(/\s+/g, " ").toLocaleLowerCase("en");
      if (!names.has(key)) names.set(key, value);
    }

    return res.json({
      categories: [...names.values()].sort((a, b) =>
        a.localeCompare(b, "en", { sensitivity: "base" })
      ),
    });
  } catch (error) {
    console.error("getProductCategories error:", error);
    return res.status(500).json({ message: "Failed to fetch categories" });
  }
}

async function getProducts(req, res) {
  const tenantId = getTenantId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  // STORVEX_P04_C2
  // Use the existing database-backed authentication decision.
  // STORVEX_P04_C2_OWNER_AUTHORITY
  const canViewCosts = req.user?.isOwner === true;

  const limitRaw = toInt(req.query.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 && limitRaw <= 200 ? limitRaw : 50;
  const cursor = cleanString(req.query.cursor);
  const sort = normalizeSort(req.query.sort);
  const lowStock = cleanBool(req.query.lowStock) === true;
  const outOfStock = cleanBool(req.query.outOfStock) === true;
  const inStock = cleanBool(req.query.inStock) === true;
  const thresholdRaw = toInt(req.query.threshold);
  const threshold =
    Number.isFinite(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 9999
      ? thresholdRaw
      : 5;

  try {
    const scope = resolveInventoryScope(req);
    const where = buildProductWhere(req);
    const orderBy = buildProductOrderBy(sort);

    // STORVEX_P03_COMPLETE
    const stockFiltered = lowStock || outOfStock || inStock;
    const stockSorted = sort === "stock_low" || sort === "stock_high";
    let filtered;
    let nextCursor;

    if (!stockFiltered && !stockSorted) {
      const products = await prisma.product.findMany({
        where,
        orderBy,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        take: limit,
        select: productSelect(),
      });

      const branchMap = await getBranchInventoryMap(
        tenantId,
        scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
        products.map((p) => p.id),
      );

      const enriched = attachBranchStock(
        products,
        branchMap,
        scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
      );

      filtered = enriched;
      nextCursor = products.length === limit
        ? products[products.length - 1].id
        : null;
    } else {
      // Evaluate stock against the same authorized branch
      // across the full matching catalogue before pagination.
      const matches = [];
      let scanCursor = null;

      for (;;) {
        const batch = await prisma.product.findMany({
          where,
          orderBy,
          ...(scanCursor
            ? { cursor: { id: scanCursor }, skip: 1 }
            : {}),
          take: 200,
          select: productSelect(),
        });

        if (batch.length === 0) break;

        const branchMap = await getBranchInventoryMap(
          tenantId,
          scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
          batch.map((p) => p.id),
        );

        const enriched = attachBranchStock(
          batch,
          branchMap,
          scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
        );

        matches.push(...filterProductsByScopeStock(
          enriched,
          { lowStock, outOfStock, inStock, threshold },
        ));

        if (batch.length < 200) break;
        scanCursor = batch[batch.length - 1].id;
      }

      if (stockSorted) {
        matches.sort((a, b) => {
          const aq = Number(a.effectiveStockQty || 0);
          const bq = Number(b.effectiveStockQty || 0);
          const difference = sort === "stock_low"
            ? aq - bq : bq - aq;
          return difference ||
            String(a.name || "").localeCompare(String(b.name || "")) ||
            String(a.id).localeCompare(String(b.id));
        });
      }

      const offset = cursor
        ? matches.findIndex((p) => p.id === cursor) + 1
        : 0;

      if (cursor && offset === 0) {
        return res.status(400).json({
          message: "Invalid product cursor",
        });
      }

      filtered = matches.slice(offset, offset + limit);
      nextCursor = offset + limit < matches.length
        ? filtered[filtered.length - 1].id
        : null;
    }

    const ownerVisibleProducts = await Promise.all(
      filtered.map((product) => serializeOwnerProduct(product)),
    );

    return res.json({
      products: withListingAliases(ownerVisibleProducts).map((product) => {
        if (canViewCosts) return product;
        const { costPrice, ...visibleProduct } = product;
        return visibleProduct;
      }),
      canViewCosts,
      count: filtered.length,
      nextCursor,
      branchScope: scope,
    });
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error(err);
    return res.status(500).json({ message: "Failed to fetch products" });
  }
}

async function searchProducts(req, res) {
  const tenantId = getTenantId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  const q = cleanString(req.query.q);
  const limitRaw = toInt(req.query.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 && limitRaw <= 50 ? limitRaw : 20;

  if (!q) return res.json({ products: [], count: 0 });

  try {
    const scope = resolveInventoryScope(req);

    const products = await prisma.product.findMany({
      where: {
        tenantId,
        isActive: true,
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { sku: { contains: q, mode: "insensitive" } },
          { serial: { contains: q, mode: "insensitive" } },
          { barcode: { contains: q, mode: "insensitive" } },
          { brand: { contains: q, mode: "insensitive" } },
          { category: { contains: q, mode: "insensitive" } },
          { subcategory: { contains: q, mode: "insensitive" } },
          { subcategoryOther: { contains: q, mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        name: true,
        sku: true,
        serial: true,
        barcode: true,
        category: true,
        subcategory: true,
        subcategoryOther: true,
        brand: true,
        minStockLevel: true,
        sellPrice: true,
        stockQty: true,
        images: {
          orderBy: [
            { isPrimary: "desc" },
            { sortOrder: "asc" },
            { createdAt: "asc" },
          ],
          take: 3,
          select: {
            id: true,
            key: true,
            url: true,
            altText: true,
            sortOrder: true,
            isPrimary: true,
            imageType: true,
            isMarketplaceApproved: true,
            width: true,
            height: true,
            thumbnailUrl: true,
            thumbnailWidth: true,
            thumbnailHeight: true,
            createdAt: true,
          },
        },
        ...(typeof prisma.product.fields?.categoryAttributes !== "undefined" ? { categoryAttributes: true } : {}),
        ...(typeof prisma.product.fields?.marketplaceAttributes !== "undefined" ? { marketplaceAttributes: true } : {}),
        ...(typeof prisma.product.fields?.marketplaceCategory !== "undefined" ? { marketplaceCategory: true } : {}),
        ...(typeof prisma.product.fields?.marketplaceStatus !== "undefined" ? { marketplaceStatus: true } : {}),
      },
      orderBy: [{ name: "asc" }, { createdAt: "desc" }],
      take: limit,
    });

    const branchMap = await getBranchInventoryMap(
      tenantId,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
      products.map((p) => p.id),
    );

    const enriched = attachBranchStock(
      products,
      branchMap,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
    );

    const serializedProducts = await Promise.all(
      enriched.map((product) => serializeOwnerProduct(product)),
    );

    return res.json({
      products: withListingAliases(serializedProducts),
      count: serializedProducts.length,
      branchScope: scope,
    });
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error(err);
    return res.status(500).json({ message: "Failed to search products" });
  }
}

async function getProductById(req, res) {
  const tenantId = getTenantId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  const id = req.params.id;

  try {
    const scope = resolveInventoryScope(req);

    const product = await prisma.product.findFirst({
      where: { id, tenantId },
      select: productSelect(),
    });

    if (!product) return res.status(404).json({ message: "Product not found" });

    const branchMap = await getBranchInventoryMap(
      tenantId,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
      [product.id],
    );

    const [enriched] = attachBranchStock(
      [product],
      branchMap,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
    );

    const ownerVisibleProduct = await serializeOwnerProduct(enriched);
    const visible = withListingAliases(ownerVisibleProduct);
    if (req.user?.isOwner !== true) {
      delete visible.costPrice;
      delete visible.purchaseCost;
      delete visible.inventoryCostBalance;
    }
    return res.json({
      ...visible,
      branchScope: scope,
    });
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error(err);
    return res.status(500).json({ message: "Failed to fetch product" });
  }
}

async function createProduct(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  try {
    const activeBranch = await ensureWritableBranchAccessOrThrow(req);
    const data = normalizeProductInput(req.body || {}, { isCreate: true });

    if (!data.sku) {
      data.sku = await generateUniqueSku(prisma, {
        tenantId,
        name: data.name,
        brand: data.brand,
        category: data.category,
      });
    }

    await ensureUniqueProductFields({
      tx: prisma,
      tenantId,
      serial: data.serial,
      barcode: data.barcode,
      sku: data.sku,
    });

    const created = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          tenantId,
          name: data.name,
          sku: data.sku,
          serial: data.serial,
          barcode: data.barcode,
          category: data.category,
          subcategory: data.subcategory,
          subcategoryOther: data.subcategoryOther,
          brand: data.brand,
          notes: data.notes || null,
          categoryAttributes: data.categoryAttributes,
          minStockLevel: data.minStockLevel,
          costPrice: data.costPrice,
          sellPrice: data.sellPrice,
          stockQty: data.stockQty,
          isActive: true,
        },
        select: productSelect(),
      });

      await createOrSetBranchInventoryIfPossible(tx, {
        tenantId,
        branchId: activeBranch.id,
        productId: product.id,
        qtyOnHand: data.stockQty,
      });

      // STORVEX_S04D4G_OPENING_COST
      const costing = (
        await import("./inventoryCostTransaction.cjs")
      ).default;

      let openingCostEvidence = null;

      if (costing.COSTING_ACTIVE) {
        const engine = (
          await import("./inventoryCostEngine.cjs")
        ).default;

        if (data.stockQty > 0) {
          if (req.user?.isOwner !== true ||
              req.user?.tenantId !== tenantId) {
            throw new Error("OWNER_OPENING_COST_REQUIRED");
          }

          const reference = String(
            req.body?.openingCostEvidenceReference || ""
          ).trim();

          const exactCost = req.body?.openingUnitCost;

          if (!reference || reference.length > 250 ||
              typeof exactCost !== "string") {
            throw new Error("OPENING_COST_EVIDENCE_REQUIRED");
          }

          const balance = engine.opening({
            qty: data.stockQty,
            unitCost: exactCost,
          });

          openingCostEvidence = {
            reference,
            unitCost: exactCost,
            quantity: data.stockQty,
            balance,
          };
        } else {
          openingCostEvidence = {
            reference: "EMPTY_OPENING_INVENTORY",
            quantity: 0,
            balance: "0.000000",
          };
        }

        const updated = await tx.$queryRaw`
          UPDATE "BranchInventory"
          SET "inventoryCostBalance" =
            CAST(${openingCostEvidence.balance} AS numeric)
          WHERE "tenantId" = ${tenantId}
            AND "branchId" = ${activeBranch.id}
            AND "productId" = ${product.id}
            AND "qtyOnHand" = ${data.stockQty}
            AND "inventoryCostBalance" IS NULL
          RETURNING "id"
        `;

        if (updated.length !== 1) {
          throw new Error("OPENING_COST_CONFLICT");
        }
      }

      const syncedTotal = await syncProductTotalStockFromBranchesTx(tx, {
        tenantId,
        productId: product.id,
      });

      await writeAuditLog(tx, {
        required: openingCostEvidence !== null,
        tenantId,
        userId,
        branchId: activeBranch.id,
        entity: "PRODUCT",
        entityId: product.id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_CREATED,
        metadata: {
          branchId: activeBranch.id,
          branchCode: activeBranch.code,
          name: product.name,
          sku: product.sku,
          notes: product.notes,
          barcode: product.barcode,
          branchStockQty: data.stockQty,
          ...(openingCostEvidence ? {
            openingCostEvidence,
          } : {}),
          stockQty: syncedTotal ?? product.stockQty,
          costPrice: product.costPrice,
          sellPrice: product.sellPrice,
        },
      });

      return tx.product.findFirst({
        where: { id: product.id, tenantId },
        select: productSelect(),
      });
    });

    const branchMap = await getBranchInventoryMap(tenantId, activeBranch.id, [created.id]);
    const [enriched] = attachBranchStock([created], branchMap, activeBranch.id);

    const visible = withListingAliases(enriched);
    if (req.user?.isOwner !== true) {
      delete visible.costPrice;
      delete visible.purchaseCost;
      delete visible.inventoryCostBalance;
    }
    return res.status(201).json({
      ...visible,
      branchScope: { mode: "SINGLE_BRANCH", branchId: activeBranch.id },
    });
  } catch (err) {
    const code = err?.code;
    const msg = String(err?.message || "");

    if (handleBranchError(res, err)) return;
    if (code === "NAME_REQUIRED" || msg === "NAME_REQUIRED") {
      return res.status(400).json({ message: "name is required" });
    }
    if (code === "INVALID_COST_PRICE" || msg === "INVALID_COST_PRICE") {
      return res.status(400).json({ message: "costPrice must be a non-negative number" });
    }
    if (code === "INVALID_SELL_PRICE" || msg === "INVALID_SELL_PRICE") {
      return res.status(400).json({ message: "sellPrice must be a non-negative number" });
    }
    if (code === "INVALID_STOCK_QTY" || msg === "INVALID_STOCK_QTY") {
      return res.status(400).json({ message: "stockQty must be a non-negative integer" });
    }
    if (code === "INVALID_MIN_STOCK" || msg === "INVALID_MIN_STOCK") {
      return res.status(400).json({ message: "minStockLevel must be 0 or more" });
    }
    if (code === "SERIAL_EXISTS" || msg === "SERIAL_EXISTS") {
      return res.status(400).json({ message: "serial already exists in this tenant" });
    }
    if (code === "BARCODE_EXISTS" || msg === "BARCODE_EXISTS") {
      return res.status(400).json({ message: "barcode already exists in this tenant" });
    }
    if (code === "SKU_EXISTS" || msg === "SKU_EXISTS") {
      return res.status(400).json({ message: "sku already exists in this tenant" });
    }

    console.error(err);
    return res.status(500).json({ message: "Failed to create product" });
  }
}

async function updateProduct(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  const id = req.params.id;

  try {
    const data = normalizeProductInput(req.body || {}, { isCreate: false });

    if (Object.keys(data).length === 0) {
      return res.status(400).json({ message: "No fields to update" });
    }

    const existing = await prisma.product.findFirst({
      where: { id, tenantId },
      select: productSelect(),
    });

    if (!existing) {
      return res.status(404).json({ message: "Product not found" });
    }

    await ensureUniqueProductFields({
      tx: prisma,
      tenantId,
      id,
      serial: data.serial,
      barcode: data.barcode,
      sku: data.sku,
    });

    const activeBranchId = getActiveBranchId(req);

    const next = await prisma.$transaction(async (tx) => {

      // STORVEX_C024_PRICE_CORRECTION_AUTHORITY

      const lockedProducts = await tx.$queryRaw`
        SELECT "costPrice", "sellPrice"
        FROM "Product"
        WHERE id=${id}
          AND "tenantId"=${tenantId}
        FOR UPDATE
      `;

      if (lockedProducts.length !== 1) {
        throw new Error("PRODUCT_NOT_FOUND");
      }

      const lockedProduct = lockedProducts[0];

      for (const field of ["costPrice", "sellPrice"]) {
        if (
          Object.prototype.hasOwnProperty.call(data,field)
        ) {
          if (
            Number(data[field]) !==
            Number(lockedProduct[field])
          ) {
            throw new Error("PRICE_CORRECTION_APPROVAL_REQUIRED");
          }

          // Preserve ordinary edits containing unchanged prices.
          delete data[field];
        }
      }


      const updated = await tx.product.update({
        where: { id },
        data,
        select: productSelect(),
      });

      await writeAuditLog(tx, {
        tenantId,
        userId,
        branchId: activeBranchId,
        entity: "PRODUCT",
        entityId: updated.id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_UPDATED,
        metadata: {
          branchId: activeBranchId,
          before: {
            name: existing.name,
            sku: existing.sku,
            serial: existing.serial,
            barcode: existing.barcode,
            category: existing.category,
            subcategory: existing.subcategory,
            subcategoryOther: existing.subcategoryOther,
            brand: existing.brand,
            notes: existing.notes,
            categoryAttributes: existing.categoryAttributes,
            minStockLevel: existing.minStockLevel,
            costPrice: existing.costPrice,
            sellPrice: existing.sellPrice,
          },
          after: {
            name: updated.name,
            sku: updated.sku,
            serial: updated.serial,
            barcode: updated.barcode,
            category: updated.category,
            subcategory: updated.subcategory,
            subcategoryOther: updated.subcategoryOther,
            brand: updated.brand,
            notes: updated.notes,
            categoryAttributes: updated.categoryAttributes,
            minStockLevel: updated.minStockLevel,
            costPrice: updated.costPrice,
            sellPrice: updated.sellPrice,
          },
        },
      });

      return updated;
    });

    const scope = resolveInventoryScope(req);
    const branchMap = await getBranchInventoryMap(
      tenantId,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
      [next.id],
    );
    const [enriched] = attachBranchStock(
      [next],
      branchMap,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
    );

    if (
      existing.marketplaceStatus === "PUBLISHED"
    ) {
      await invalidatePublicProductsCache();
    }


    const visible = withListingAliases(enriched);

    if (req.user?.isOwner !== true) {
      delete visible.costPrice;
      delete visible.purchaseCost;
      delete visible.inventoryCostBalance;
    }

    return res.json({
      ...visible,
      branchScope: scope
    });

  } catch (err) {
    const code = err?.code;
    const msg = String(err?.message || "");

    if (handleBranchError(res, err)) return;

    if (msg === "PRICE_CORRECTION_APPROVAL_REQUIRED") {
      return res.status(409).json({
        code: msg,
        message:
          "Submit selling price or purchase cost corrections from the Corrections tab."
      });
    }


    if (code === "PRODUCT_NOT_FOUND" || msg === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }
    if (code === "NAME_REQUIRED" || msg === "NAME_REQUIRED") {
      return res.status(400).json({ message: "name cannot be empty" });
    }
    if (code === "INVALID_COST_PRICE" || msg === "INVALID_COST_PRICE") {
      return res.status(400).json({ message: "costPrice must be a non-negative number" });
    }
    if (code === "INVALID_SELL_PRICE" || msg === "INVALID_SELL_PRICE") {
      return res.status(400).json({ message: "sellPrice must be a non-negative number" });
    }
    if (code === "INVALID_MIN_STOCK" || msg === "INVALID_MIN_STOCK") {
      return res.status(400).json({ message: "minStockLevel must be 0 or more" });
    }
    if (code === "STOCK_QTY_FORBIDDEN" || msg === "STOCK_QTY_FORBIDDEN") {
      return res.status(400).json({
        message: "Use stock adjustment endpoint to change stock quantity",
      });
    }
    if (code === "SERIAL_EXISTS" || msg === "SERIAL_EXISTS") {
      return res.status(400).json({ message: "serial already exists in this tenant" });
    }
    if (code === "BARCODE_EXISTS" || msg === "BARCODE_EXISTS") {
      return res.status(400).json({ message: "barcode already exists in this tenant" });
    }
    if (code === "SKU_EXISTS" || msg === "SKU_EXISTS") {
      return res.status(400).json({ message: "sku already exists in this tenant" });
    }

    console.error(err);
    return res.status(500).json({ message: "Failed to update product" });
  }
}

async function deleteProduct(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  const id = req.params.id;
  const activeBranchId = getActiveBranchId(req);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.product.findFirst({
        where: { id, tenantId },
        select: { id: true, isActive: true, name: true },
      });

      if (!existing) {
        const e = new Error("PRODUCT_NOT_FOUND");
        e.code = "PRODUCT_NOT_FOUND";
        throw e;
      }

      if (!existing.isActive) {
        return { alreadyInactive: true };
      }

      await tx.product.update({
        where: { id },
        data: { isActive: false },
      });

      await writeAuditLog(tx, {
        tenantId,
        userId,
        branchId: activeBranchId,
        entity: "PRODUCT",
        entityId: id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_DEACTIVATED,
        metadata: { branchId: activeBranchId, name: existing.name },
      });

      return { alreadyInactive: false };
    });

    if (result.alreadyInactive) {
      return res.json({ message: "Product already inactive" });
    }

    await invalidatePublicProductsCache();

    return res.json({ message: "Product deactivated" });
  } catch (err) {
    const code = err?.code;
    const msg = String(err?.message || "");

    if (code === "PRODUCT_NOT_FOUND" || msg === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }

    console.error(err);
    return res.status(500).json({ message: "Failed to deactivate product" });
  }
}

async function activateProduct(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  const id = req.params.id;
  const activeBranchId = getActiveBranchId(req);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.product.findFirst({
        where: { id, tenantId },
        select: { id: true, isActive: true, name: true },
      });

      if (!existing) {
        const e = new Error("PRODUCT_NOT_FOUND");
        e.code = "PRODUCT_NOT_FOUND";
        throw e;
      }

      if (existing.isActive) {
        return { alreadyActive: true };
      }

      await tx.product.update({
        where: { id },
        data: { isActive: true },
      });

      await writeAuditLog(tx, {
        tenantId,
        userId,
        branchId: activeBranchId,
        entity: "PRODUCT",
        entityId: id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_ACTIVATED,
        metadata: { branchId: activeBranchId, name: existing.name },
      });

      return { alreadyActive: false };
    });

    if (result.alreadyActive) {
      return res.json({ message: "Product already active" });
    }

    await invalidatePublicProductsCache();

    return res.json({ message: "Product activated" });
  } catch (err) {
    const code = err?.code;
    const msg = String(err?.message || "");

    if (code === "PRODUCT_NOT_FOUND" || msg === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }

    console.error(err);
    return res.status(500).json({ message: "Failed to activate product" });
  }
}

async function adjustStock(req, res) {
  try {
    const tenantId = req.user?.tenantId;
    const userId = getUserId(req);
    const userRole = String(req.user?.role || "").toUpperCase();
    const activeBranch = await ensureWritableBranchAccessOrThrow(req);

    if (!tenantId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const productId = String(req.params.id || "");
    const type =
      normalizeAdjustmentType(req.body.type);

    // STORVEX_C02_CENTRALIZED_COUNT_CORRECTION
    if (type === "CORRECTION") {
      return res.status(409).json({
        code: "CORRECTION_APPROVAL_REQUIRED",
        message: "Submit stock count corrections from the Corrections tab."
      });
    }

    const rawNote =
      cleanString(req.body.note);

    const reason =
      normalizeStockAdjustmentReason(
        type,
        req.body.reason ??
          req.body.lossReason,
      );

    if (!productId) {
      return res.status(400).json({ message: "Missing product id" });
    }

    if (!type) {
      return res.status(400).json({
        message: "Invalid type. Use RESTOCK, LOSS, or CORRECTION.",
      });
    }

    if (!reason) {
      return res.status(400).json({
        message:
          "Choose a valid reason for this stock update.",
        code:
          "STOCK_ADJUSTMENT_REASON_REQUIRED",
      });
    }

    if (reason === "OTHER" && !rawNote) {
      return res.status(400).json({
        message:
          "Explain the stock update when Other is selected.",
        code:
          "STOCK_ADJUSTMENT_NOTE_REQUIRED",
      });
    }

    const note = rawNote;

    const isOwner = userRole === "OWNER";
    // The route has already verified effective INVENTORY_ADJUST, including
    // individual staff overrides. Align Manager and Storekeeper routine
    // adjustments with that gate; retain legacy granular checks for others.
    const isAuthorizedInventoryOperator =
      (userRole === "MANAGER" || userRole === "STOREKEEPER") &&
      hasDbPermission(req, "INVENTORY_ADJUST");

    if (!isOwner && !isAuthorizedInventoryOperator) {
      if (type === "RESTOCK" && !hasDbPermission(req, "stock.restock")) {
        return res.status(403).json({
          message: "Forbidden",
          code: "MISSING_PERMISSION",
          requiredPermission: "stock.restock",
        });
      }

      if (type === "LOSS" && !hasDbPermission(req, "stock.loss")) {
        return res.status(403).json({
          message: "Forbidden",
          code: "MISSING_PERMISSION",
          requiredPermission: "stock.loss",
        });
      }

      if (type === "CORRECTION" && !hasDbPermission(req, "stock.correction")) {
        return res.status(403).json({
          message: "Forbidden",
          code: "MISSING_PERMISSION",
          requiredPermission: "stock.correction",
        });
      }
    }

    const quantity = toInt(req.body.quantity);
    const newStockQty = toInt(req.body.newStockQty);

    if (type === "RESTOCK" || type === "LOSS") {
      if (!Number.isInteger(quantity) || quantity <= 0) {
        return res.status(400).json({
          message: "quantity must be a positive number",
        });
      }
    }

    if (type === "CORRECTION") {
      if (!Number.isInteger(newStockQty) || newStockQty < 0) {
        return res.status(400).json({
          message: "newStockQty must be 0 or more",
        });
      }
    }

    const result = await prisma.$transaction(
      async (tx) => {
        const product = await tx.product.findFirst({
          where: { id: productId, tenantId },
          select: {
            id: true,
            name: true,
            stockQty: true,
            sku: true,
            barcode: true,
            serial: true,
          },
        });

        if (!product) {
          throw new Error("PRODUCT_NOT_FOUND");
        }

        const branchInventory = await getOrCreateBranchInventoryTx(tx, {
          tenantId,
          branchId: activeBranch.id,
          productId: product.id,
        });

        if (!branchInventory) {
          throw new Error("BRANCH_INVENTORY_UNAVAILABLE");
        }

        const beforeQtyBranch = Number(branchInventory.qtyOnHand || 0);

        let delta = 0;
        let afterQty = beforeQtyBranch;

        if (type === "RESTOCK") {
          delta = quantity;
          afterQty = beforeQtyBranch + quantity;
        } else if (type === "LOSS") {
          delta = -quantity;
          afterQty = beforeQtyBranch - quantity;
        } else {
          delta = newStockQty - beforeQtyBranch;
          afterQty = newStockQty;
        }

        if (afterQty < 0) {
          throw new Error("NEGATIVE_STOCK");
        }

        // STORVEX_RESERVATION_ADJUSTMENT_SAFETY_V1
        // Do not reduce physical inventory below existing customer commitments.
        // Use a conditional write to remain safe during concurrent checkouts.
        // STORVEX_S04D4_HISTORICAL_COSTING
        const costing = (await import("./inventoryCostTransaction.cjs")).default;
        let costMovement = null;

        // STORVEX_S04D4J_MANUAL_ACQUISITION
        let acquisitionEvidence = null;

        if (costing.COSTING_ACTIVE && delta !== 0) {
          const costScope = {
            tenantId,
            branchId: activeBranch.id,
            productId: product.id,
          };

          if (delta > 0) {
            // Returns and transfers require original transaction evidence.
            // Never allow arbitrary acquisition prices to replace that evidence.
            if (![
              "SUPPLIER_DELIVERY",
              "OPENING_STOCK",
              "FOUND_STOCK",
              "OTHER"
            ].includes(reason)) {
              throw new Error(
                "ORIGINAL_STOCK_TRANSACTION_REQUIRED"
              );
            }

            if (
              req.user?.isOwner !== true ||
              req.user?.tenantId !== tenantId ||
              !userId
            ) {
              throw new Error(
                "OWNER_ACQUISITION_COST_REQUIRED"
              );
            }

            const unitCost = req.body?.acquisitionUnitCost;
            const reference = String(
              req.body?.acquisitionEvidenceReference || ""
            ).trim();

            if (
              typeof unitCost !== "string" ||
              !/^[0-9]+(?:[.][0-9]{1,6})?$/.test(unitCost) ||
              !reference ||
              reference.length > 250
            ) {
              throw new Error(
                "STOCK_ACQUISITION_COST_REQUIRED"
              );
            }

            if (
              reason === "OPENING_STOCK" &&
              beforeQtyBranch !== 0
            ) {
              throw new Error(
                "OPENING_STOCK_ALREADY_EXISTS"
              );
            }

            acquisitionEvidence = {
              reference,
              unitCost,
              authorizedById: userId,
              quantity: delta,
              reason,
            };

            costMovement = await costing.applyMovement(
              tx, costScope, {
                type: "SUPPLIER_RECEIPT",
                quantity: delta,
                unitCost,
              }
            );

            costMovement.costEvidenceSource =
              "OWNER_ATTESTED_MANUAL_ACQUISITION";

          } else {
            costMovement = await costing.applyMovement(
              tx, costScope, {
                type: "STOCK_LOSS",
                quantity: Math.abs(delta),
              }
            );
          }

          if (
            costMovement.beforeQty !== beforeQtyBranch ||
            costMovement.afterQty !== afterQty
          ) {
            throw new Error("STOCK_RESERVED_OR_CHANGED");
          }
        } else {
        const adjusted = await tx.$queryRaw`
          UPDATE "BranchInventory"
             SET "qtyOnHand" = ${afterQty},
                 "updatedAt" = NOW()
           WHERE "id" = ${branchInventory.id}
             AND "tenantId" = ${tenantId}
             AND "branchId" = ${activeBranch.id}
             AND "productId" = ${product.id}
             AND "qtyOnHand" = ${beforeQtyBranch}
             AND "qtyReserved" >= 0
             AND "qtyReserved" <= ${afterQty}
          RETURNING "id"
        `;
        if (adjusted.length !== 1) {
          throw new Error("STOCK_RESERVED_OR_CHANGED");
        }
        }

        const globalAfterQty = await syncProductTotalStockFromBranchesTx(tx, {
          tenantId,
          productId: product.id,
        });

        const adj = await tx.stockAdjustment.create({
          data: {
            tenantId,
            branchId: activeBranch.id,
            productId: product.id,
            type,
            delta,
            beforeQty: beforeQtyBranch,
            afterQty,
            reason,
            note: note || null,
            createdById: userId || null,
            ...(costMovement ? {
              unitCostSnapshot: costMovement.unitCostSnapshot,
              costValueBefore: costMovement.costValueBefore,
              costValueDelta: costMovement.costValueDelta,
              costValueAfter: costMovement.costValueAfter,
              costEvidenceSource: costMovement.costEvidenceSource,
            } : {}),
          },
          select: {
            id: true,
            branchId: true,
            type: true,
            delta: true,
            beforeQty: true,
            afterQty: true,
            reason: true,
            note: true,
            createdAt: true,
          },
        });

        await writeAuditLog(tx, {
            required: true,
          tenantId,
          userId,
          branchId: activeBranch.id,
          entity: "PRODUCT",
          entityId: product.id,
          action: INVENTORY_AUDIT_ACTIONS.PRODUCT_UPDATED,
          metadata: {
            event: "STOCK_ADJUSTED",
            adjustmentId: adj.id,
            branchId: activeBranch.id,
            branchCode: activeBranch.code,
            productId: product.id,
            productName: product.name,
            type,
            delta,
            beforeQty: beforeQtyBranch,
            afterQty,
            globalAfterQty,
            reason,
            note: note || null,
            ...(acquisitionEvidence ? {
              acquisitionEvidence,
            } : {}),
          },
        });

        return {
          productId: product.id,
          productName: product.name,
          branchId: activeBranch.id,
          branchCode: activeBranch.code,
          beforeQty: beforeQtyBranch,
          afterQty,
          delta,
          type,
          adjustmentId: adj.id,
          reason,
          globalAfterQty,
        };
      },
      {
        maxWait: 10000,
        timeout: 20000,
      },
    );

    await invalidatePublicProductsCache();

    return res.status(201).json({
      message: "Stock updated",
      ...result,
    });
  } catch (err) {
    const msg = String(err?.message || "");

    if (handleBranchError(res, err)) return;

    if (msg === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }

    if (msg === "STOCK_ACQUISITION_COST_REQUIRED" ||
        msg === "OPENING_COST_EVIDENCE_REQUIRED") {
      return res.status(409).json({
        code: msg,
        message: "Verified inventory cost evidence is required.",
      });
    }

    if (msg === "OWNER_ACQUISITION_COST_REQUIRED") {
      return res.status(403).json({
        code: msg,
        message: "Owner authorization is required to establish inventory cost.",
      });
    }

    if (msg === "ORIGINAL_STOCK_TRANSACTION_REQUIRED") {
      return res.status(409).json({
        code: msg,
        message: "Use the original return or transfer transaction to restore stock.",
      });
    }

    if (msg === "OPENING_STOCK_ALREADY_EXISTS") {
      return res.status(409).json({
        code: msg,
        message: "Opening stock already exists at this location.",
      });
    }

    if ([
      "INVALID_COST_PRECISION",
      "COST_OVERFLOW",
      "COST_EVIDENCE_REQUIRED",
      "INVALID_STOCK_QUANTITY"
    ].includes(msg)) {
      return res.status(400).json({
        code: msg,
        message: "Enter a valid acquisition cost and quantity.",
      });
    }

    if (msg === "NEGATIVE_STOCK") {
      return res.status(400).json({ message: "Stock cannot go below 0" });
    }

    if (msg === "STOCK_RESERVED_OR_CHANGED" ||
        msg === "INSUFFICIENT_AVAILABLE_STOCK") {
      return res.status(409).json({
        message: "Some units are already reserved. Review the reservations before changing this stock count.",
        code: "STOCK_RESERVED_OR_CHANGED",
      });
    }

    if (msg === "BRANCH_INVENTORY_UNAVAILABLE") {
      return res.status(500).json({
        message: "Branch inventory is not available",
        code: "BRANCH_INVENTORY_UNAVAILABLE",
      });
    }

    if (err?.code === "P2028") {
      return res.status(503).json({
        message: "Stock update transaction timed out. Please retry.",
        code: "STOCK_TRANSACTION_TIMEOUT",
      });
    }

    console.error("adjustStock error:", err);
    return res.status(500).json({ message: "Failed to adjust stock" });
  }
}

async function listStockAdjustments(req, res) {
  try {
    const tenantId = req.user?.tenantId;
    if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

    const scope = resolveInventoryScope(req);

    const costing = (
      await import("./inventoryCostTransaction.cjs")
    ).default;

    const canViewFinancialImpact =
      req.user?.isOwner === true &&
      costing.COSTING_ACTIVE;
    const productId = String(req.params.id || "");
    if (!productId) return res.status(400).json({ message: "Missing product id" });

    const rows = await prisma.stockAdjustment.findMany({
      where: {
        tenantId,
        productId,
        ...(scope.mode === "SINGLE_BRANCH" && scope.branchId ? { branchId: scope.branchId } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        branchId: true,
        type: true,
        delta: true,
        beforeQty: true,
        afterQty: true,
        reason: true,
        note: true,
        ...(canViewFinancialImpact ? {
          unitCostSnapshot: true,
          costValueBefore: true,
          costValueDelta: true,
          costValueAfter: true,
          costEvidenceSource: true,
        } : {}),
        createdAt: true,
        branch: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        createdBy: { select: { name: true } },
      },
    });

    return res.json({
      adjustments: rows,
      branchScope: scope,
      canViewFinancialImpact,
    });
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error("listStockAdjustments error:", err);
    return res.status(500).json({ message: "Failed to load stock history" });
  }
}

async function listAllStockAdjustments(req, res) {
  try {
    const tenantId = req.user?.tenantId;
    if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

    const scope = resolveInventoryScope(req);

    const costing = (
      await import("./inventoryCostTransaction.cjs")
    ).default;

    const canViewFinancialImpact =
      req.user?.isOwner === true &&
      costing.COSTING_ACTIVE;
    const q = cleanString(req.query.q);
    const type = normalizeAdjustmentType(req.query.type);

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        countryCode: true,
        currencyCode: true,
        timezone: true,
      },
    });

    const range = tenantDateRange({
      from: req.query.from,
      to: req.query.to,
      tenant,
    });

    const start = range.start;
    const end = range.end;

    const limitRaw = toInt(req.query.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 && limitRaw <= 200 ? limitRaw : 50;

    const where = {
      tenantId,
      createdAt: { gte: start, lte: end },
      ...(scope.mode === "SINGLE_BRANCH" && scope.branchId ? { branchId: scope.branchId } : {}),
    };

    if (type) where.type = type;

    if (q) {
      where.product = {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { sku: { contains: q, mode: "insensitive" } },
          { serial: { contains: q, mode: "insensitive" } },
          { barcode: { contains: q, mode: "insensitive" } },
        ],
      };
    }

    const rows = await prisma.stockAdjustment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        branchId: true,
        type: true,
        delta: true,
        beforeQty: true,
        afterQty: true,
        reason: true,
        note: true,
        ...(canViewFinancialImpact ? {
          unitCostSnapshot: true,
          costValueBefore: true,
          costValueDelta: true,
          costValueAfter: true,
          costEvidenceSource: true,
        } : {}),
        createdAt: true,
        product: {
          select: {
            id: true,
            name: true,
            category: true,
            barcode: true,
            minStockLevel: true,
          },
        },
        branch: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        createdBy: { select: { name: true } },
      },
    });

    return res.json({
      range: { from: start.toISOString(), to: end.toISOString() },
      count: rows.length,
      adjustments: rows,
      canViewFinancialImpact,
      branchScope: scope,
    });
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error("listAllStockAdjustments error:", err);
    return res.status(500).json({ message: "Failed to load stock adjustments" });
  }
}

async function getInventorySummary(req, res) {
  try {
    const tenantId = req.user?.tenantId;
    if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

    const scope = resolveInventoryScope(req);
    const canViewCosts = req.user?.isOwner === true;

    // STORVEX_S04D5B_HISTORICAL_VALUATION
    const costing = (
      await import("./inventoryCostTransaction.cjs")
    ).default;

    const useHistoricalCosts =
      canViewCosts && costing.COSTING_ACTIVE;

    // STORVEX_S03_VALUATION_FILTERS
    const productId = cleanString(req.query.productId);
    const category = cleanString(req.query.category);
    const brand = cleanString(req.query.brand);

    const hasValuationFilters = Boolean(productId || category || brand);

    if (hasValuationFilters && !canViewCosts) {
      return res.status(403).json({
        message: "Inventory valuation is available to the owner.",
      });
    }

    const products = await prisma.product.findMany({
      where: {
        tenantId,
        isActive: true,
        ...(productId ? { id: productId } : {}),
        ...(category ? { category: { equals: category, mode: "insensitive" } } : {}),
        ...(brand ? { brand: { equals: brand, mode: "insensitive" } } : {}),
      },
      select: {
        id: true,
        stockQty: true,
        category: true,
        brand: true,
        ...(canViewCosts && !useHistoricalCosts
          ? {costPrice: true}
          : {}),
        sellPrice: true,
        minStockLevel: true,
      },
    });

    const branchMap = await getBranchInventoryMap(
      tenantId,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
      products.map((p) => p.id),
    );

    const enriched = attachBranchStock(
      products,
      branchMap,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
    );

    let totalActiveProducts = 0;
    let totalStockUnits = 0;
    let outOfStockCount = 0;
    let lowStockCount = 0;
    let stockCostValue = 0;
    let stockSellValue = 0;

    for (const p of enriched) {
      totalActiveProducts += 1;

      const qty = Number(p.effectiveStockQty || 0);
      const cost = Number(p.costPrice || 0);
      const sell = Number(p.sellPrice || 0);
      const minStockLevel = Number.isFinite(Number(p.minStockLevel))
        ? Number(p.minStockLevel)
        : null;

      totalStockUnits += qty;
      if (canViewCosts && !useHistoricalCosts) {
        stockCostValue += qty * cost;
      }
      stockSellValue += qty * sell;

      if (qty === 0) {
        outOfStockCount += 1;
      } else if (minStockLevel != null && qty <= minStockLevel) {
        lowStockCount += 1;
      }
    }

    let costAvailability = canViewCosts ? {
      source: "CURRENT_PURCHASE_PRICE_ESTIMATE",
      complete: false,
    } : null;

    if (useHistoricalCosts) {
      const balances = await prisma.branchInventory.findMany({
        where: {
          tenantId,
          productId: {
            in: products.map(p => p.id),
          },
          ...(scope.mode === "SINGLE_BRANCH"
            ? {branchId: scope.branchId}
            : {}),
        },
        select: {
          productId: true,
          qtyOnHand: true,
          inventoryCostBalance: true,
        },
      });

      const totals = new Map();
      let totalMicros = 0n;
      let unknownStockUnits = 0;
      let inconsistentProducts = 0;

      for (const row of balances) {
        const qty = Number(row.qtyOnHand);

        totals.set(
          row.productId,
          (totals.get(row.productId) || 0) + qty
        );

        if (row.inventoryCostBalance == null) {
          if (qty > 0) unknownStockUnits += qty;
          continue;
        }

        const value =
          row.inventoryCostBalance.toFixed(6);

        const match = /^(\d+)\.(\d{6})$/.exec(value);

        if (!match) {
          throw new Error("INVALID_INVENTORY_COST_BALANCE");
        }

        const micros =
          BigInt(match[1]) * 1000000n +
          BigInt(match[2]);

        if (qty < 0 || (qty === 0 && micros !== 0n)) {
          throw new Error("INVALID_INVENTORY_COST_BALANCE");
        }

        totalMicros += micros;
      }

      for (const product of enriched) {
        const expected = Number(
          product.effectiveStockQty || 0
        );

        const recorded = totals.get(product.id) || 0;

        if (expected !== recorded) {
          inconsistentProducts++;
        }
      }

      const complete =
        unknownStockUnits === 0 &&
        inconsistentProducts === 0;

      const exactValue =
        String(totalMicros / 1000000n) + "." +
        String(totalMicros % 1000000n).padStart(6, "0");

      stockCostValue = complete
        ? Number(exactValue)
        : null;

      costAvailability = {
        source: "HISTORICAL_INVENTORY_BALANCE",
        complete,
        unknownStockUnits,
        inconsistentProducts,
        exactValue: complete ? exactValue : null,
      };
    }

    return res.json({
      branchScope: scope,
      canViewCosts,
      historicalCostingActive: costing.COSTING_ACTIVE === true,
      // STORVEX_S03D_FINAL: facets come from the complete authorized unfiltered catalog.
      ...(canViewCosts && !hasValuationFilters ? { valuationOptions: {
        categories: [...new Set(products.map(p => p.category).filter(v => typeof v === "string" && v.trim()))].sort((a,b) => a.localeCompare(b)),
        brands: [...new Set(products.map(p => p.brand).filter(v => typeof v === "string" && v.trim()))].sort((a,b) => a.localeCompare(b)),
      } } : {}),
      summary: {
        totalActiveProducts,
        totalStockUnits,
        outOfStockCount,
        lowStockCount,
        stockSellValue,
        ...(canViewCosts ? {
          stockCostValue,
          costAvailability,
        } : {}),
      },
    });
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error("getInventorySummary error:", err);
    return res.status(500).json({ message: "Failed to load inventory summary" });
  }
}

async function reorderPdf(req, res) {
  try {
    const tenantId = getTenantId(req);
    if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

    const scope = resolveInventoryScope(req);
    const thresholdRaw = toInt(req.query.threshold);
    const threshold =
      Number.isFinite(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 9999
        ? thresholdRaw
        : 5;

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        name: true,
        phone: true,
        email: true,
        countryCode: true,
        currencyCode: true,
        timezone: true,
      },
    });

    const currencyCode = tenantCurrencyCode(tenant);

    const allActiveProducts = await prisma.product.findMany({
      where: { tenantId, isActive: true },
      orderBy: [{ name: "asc" }],
      select: {
        id: true,
        name: true,
        category: true,
        subcategory: true,
        subcategoryOther: true,
        brand: true,
        sku: true,
        barcode: true,
        sellPrice: true,
        stockQty: true,
        minStockLevel: true,
      },
      take: 1000,
    });

    const branchMap = await getBranchInventoryMap(
      tenantId,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
      allActiveProducts.map((p) => p.id),
    );

    const enriched = attachBranchStock(
      allActiveProducts,
      branchMap,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
    );

    const outOfStock = enriched.filter((p) => Number(p.effectiveStockQty || 0) === 0);

    const lowStock = enriched.filter((p) => {
      const qty = Number(p.effectiveStockQty || 0);
      if (qty <= 0) return false;
      const thresholdToUse = stockThresholdForProduct(p, threshold);
      return qty <= thresholdToUse;
    });

    const scopeLine =
      scope.mode === "SINGLE_BRANCH" && scope.branchId
        ? `Branch scope: ${scope.branchId}`
        : "Branch scope: All branches";

    const storeLine = [tenant?.name, tenant?.phone, tenant?.email].filter(Boolean).join(" • ");
    const filename = `storvex-reorder-${isoDate(new Date())}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    const doc = new PDFDocument({ margin: 40, size: "A4" });
    doc.pipe(res);

    const M = doc.page.margins.left;
    const pageW = doc.page.width;
    const pageH = doc.page.height;
    const contentW = pageW - M * 2;

    function thresholdText(p) {
      return String(stockThresholdForProduct(p, threshold));
    }

    function drawHeader() {
      doc.save();
      doc.rect(0, 0, pageW, 92).fill("#0f172a");
      doc.restore();

      doc.fillColor("#ffffff");
      doc.font("Helvetica-Bold").fontSize(20).text("Storvex", M, 22);
      doc.font("Helvetica-Bold").fontSize(16).text("Reorder List", M, 46);

      doc.font("Helvetica").fontSize(10).fillColor("#cbd5e1");
      doc.text(storeLine ? `Store: ${storeLine}` : "Store: —", M, 68);

      doc.fillColor("#0f172a");
      doc.rect(M, 98, contentW, 1).fill("#e2e8f0");

      doc.fillColor("#0f172a").font("Helvetica");
      doc.y = 114;
    }

    function drawFooter() {
      const y = pageH - doc.page.margins.bottom - 14;
      doc.font("Helvetica").fontSize(8).fillColor("#94a3b8");
      doc.text("Storvex • Reorder List", M, y, { align: "left" });
      doc.text(`Page ${doc.page.number}`, M, y, { align: "right" });
      doc.fillColor("#0f172a");
    }

    function ensureSpace(pxNeeded) {
      const bottomLimit = pageH - doc.page.margins.bottom - 22;
      if (doc.y + pxNeeded > bottomLimit) {
        drawFooter();
        doc.addPage();
        drawHeader();
      }
    }

    function drawMiniStats() {
      ensureSpace(94);

      doc.font("Helvetica").fontSize(10).fillColor("#334155");
      doc.text(`Generated: ${new Date().toISOString()}`);
      doc.text(`Default low stock level: ${threshold}`);
      doc.text(scopeLine);
      doc.moveDown(0.8);

      const gap = 12;
      const cardW = (contentW - gap * 2) / 3;
      const cardH = 62;
      const y = doc.y;

      function card(x, title, value, tone) {
        const toneColor = tone === "danger" ? "#dc2626" : tone === "warning" ? "#d97706" : "#16a34a";

        doc.save();
        doc.roundedRect(x, y, cardW, cardH, 10).fill("#ffffff").stroke("#e2e8f0");
        doc.restore();

        doc.save();
        doc.roundedRect(x, y, 8, cardH, 10).fill(toneColor);
        doc.restore();

        doc.fillColor("#475569").font("Helvetica").fontSize(10).text(title, x + 16, y + 10, { width: cardW - 24 });
        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(18).text(String(value), x + 16, y + 28, { width: cardW - 24 });

        doc.fillColor("#0f172a").font("Helvetica");
      }

      card(M, "Out of stock", outOfStock.length, "danger");
      card(M + cardW + gap, "Low stock", lowStock.length, "warning");
      card(M + (cardW + gap) * 2, "Default threshold", threshold, "warning");

      doc.y = y + cardH + 18;
    }

    function drawTable(title, rows) {
      ensureSpace(40);

      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(12).text(title);
      doc.moveDown(0.4);

      if (!rows.length) {
        doc.font("Helvetica").fontSize(10).fillColor("#64748b").text("No items.");
        doc.fillColor("#0f172a");
        doc.moveDown(0.8);
        return;
      }

      const x = M;
      const w = contentW;

      const colName = Math.floor(w * 0.42);
      const colCat = Math.floor(w * 0.24);
      const colStock = Math.floor(w * 0.10);
      const colMin = Math.floor(w * 0.10);
      const colPrice = w - colName - colCat - colStock - colMin;

      const headerH = 22;
      const rowH = 22;

      function drawHeaderRow() {
        ensureSpace(headerH + 6);

        const y = doc.y;

        doc.save();
        doc.roundedRect(x, y, w, headerH, 8).fill("#f1f5f9").stroke("#e2e8f0");
        doc.restore();

        doc.fillColor("#334155").font("Helvetica-Bold").fontSize(10);
        doc.text("Product", x + 8, y + 6, { width: colName - 16 });
        doc.text("Category", x + colName + 8, y + 6, { width: colCat - 16 });
        doc.text("Stock", x + colName + colCat, y + 6, { width: colStock - 8, align: "center" });
        doc.text("Min", x + colName + colCat + colStock, y + 6, { width: colMin - 8, align: "center" });
        doc.text("Sell", x + colName + colCat + colStock + colMin, y + 6, { width: colPrice - 8, align: "right" });

        doc.font("Helvetica").fillColor("#0f172a");
        doc.y = y + headerH;
      }

      drawHeaderRow();

      for (let i = 0; i < rows.length; i++) {
        ensureSpace(rowH + 6);

        const r = rows[i];
        const y = doc.y;

        doc.save();
        doc.rect(x, y, w, rowH).fill(i % 2 === 0 ? "#ffffff" : "#fbfdff").stroke("#e2e8f0");
        doc.restore();

        doc.fillColor("#0f172a").fontSize(10);
        doc.text(r.name || "—", x + 8, y + 6, { width: colName - 16 });

        doc.fillColor("#334155");
        doc.text(categoryText(r), x + colName + 8, y + 6, { width: colCat - 16 });

        doc.fillColor("#0f172a");
        doc.text(String(r.effectiveStockQty ?? 0), x + colName + colCat, y + 6, { width: colStock - 8, align: "center" });
        doc.text(thresholdText(r), x + colName + colCat + colStock, y + 6, { width: colMin - 8, align: "center" });

        doc.text(formatMoneyValue(r.sellPrice, currencyCode), x + colName + colCat + colStock + colMin, y + 6, {
          width: colPrice - 8,
          align: "right",
        });

        doc.y = y + rowH;

        const bottomLimit = pageH - doc.page.margins.bottom - 22;
        if (doc.y > bottomLimit) {
          drawFooter();
          doc.addPage();
          drawHeader();
          ensureSpace(30);
          doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(12).text(title);
          doc.moveDown(0.4);
          drawHeaderRow();
        }
      }

      doc.moveDown(0.8);
    }

    drawHeader();
    drawMiniStats();
    drawTable("Out of stock", outOfStock);
    drawTable("Low stock", lowStock);
    drawFooter();

    doc.end();
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error("reorderPdf error:", err);
    return res.status(500).json({ message: "Failed to export reorder PDF" });
  }
}

async function exportInventoryExcel(req, res) {
  try {
    const tenantId = getTenantId(req);
    if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

    const canViewCosts = req.user?.isOwner === true;
    const scope = resolveInventoryScope(req);
    const sort = normalizeSort(req.query.sort);
    const lowStock = cleanBool(req.query.lowStock) === true;
    const outOfStock = cleanBool(req.query.outOfStock) === true;
    const thresholdRaw = toInt(req.query.threshold);
    const threshold =
      Number.isFinite(thresholdRaw) && thresholdRaw >= 0 && thresholdRaw <= 9999
        ? thresholdRaw
        : 5;

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        name: true,
        countryCode: true,
        currencyCode: true,
        timezone: true,
      },
    });

    const currencyCode = tenantCurrencyCode(tenant);
    const timezone = tenantTimezone(tenant);

    const products = await prisma.product.findMany({
      where: buildProductWhere(req),
      orderBy: buildProductOrderBy(sort),
      take: 5000,
      select: { ...productSelect(), costPrice: canViewCosts },
    });

    const branchMap = await getBranchInventoryMap(
      tenantId,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
      products.map((p) => p.id),
    );

    const enriched = attachBranchStock(
      products,
      branchMap,
      scope.mode === "SINGLE_BRANCH" ? scope.branchId : null,
    );

    const filtered = filterProductsByScopeStock(sortByEffectiveStock(enriched, sort), {
      lowStock,
      outOfStock,
      threshold,
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Storvex";
    workbook.created = new Date();

    const ws = workbook.addWorksheet("Inventory");

    ws.properties.defaultRowHeight = 20;
    ws.views = [{ state: "frozen", ySplit: 1 }];

    makeWorkbookHeaderRow(ws, [
      "Product Name",
      "Brand",
      "Category",
      "SKU",
      "Barcode",
      "Serial / IMEI",
      ...(canViewCosts ? ["Buy Price"] : []),
      "Sell Price",
      "Stock Qty",
      "Branch Stock Qty",
      "Min Stock Level",
      "Stock Status",
      "Active",
      "Created At",
    ]);

    for (const p of filtered) {
      const qty = Number(p.effectiveStockQty || 0);
      const thresholdToUse = stockThresholdForProduct(p, threshold);

      let stockStatus = "Healthy";
      if (qty === 0) stockStatus = "Out of stock";
      else if (qty <= thresholdToUse) stockStatus = "Low stock";

      ws.addRow([
        p.name || "",
        p.brand || "",
        categoryText(p),
        p.sku || "",
        p.barcode || "",
        p.serial || "",
        ...(canViewCosts ? [Number(p.costPrice || 0)] : []),
        Number(p.sellPrice || 0),
        qty,
        p.branchStockQty == null ? "" : Number(p.branchStockQty || 0),
        thresholdToUse,
        stockStatus,
        p.isActive ? "Yes" : "No",
        p.createdAt ? formatTenantDateTime(p.createdAt, timezone) : "",
      ]);
    }

    ws.insertRow(1, [
      tenant?.name ? `${tenant.name} Inventory Export` : "Inventory Export",
      ...Array(canViewCosts ? 12 : 11).fill(""),
      `Generated ${formatTenantDateTime(new Date(), timezone)}`,
    ]);
    ws.mergeCells(canViewCosts ? "A1:M1" : "A1:L1");
    ws.getCell("A1").font = { bold: true, size: 14 };
    ws.getCell("A1").alignment = { vertical: "middle" };
    ws.getCell(canViewCosts ? "N1" : "M1").font = { italic: true, size: 10 };
    ws.getRow(1).height = 22;

    if (canViewCosts) ws.getColumn(7).numFmt = `#,##0 "${currencyCode}"`;
    ws.getColumn(canViewCosts ? 8 : 7).numFmt = `#,##0 "${currencyCode}"`;

    styleDataRows(ws);
    autosizeWorksheet(ws);

    const filename = `storvex-inventory-${isoDate(new Date())}.xlsx`;

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error("exportInventoryExcel error:", err);
    return res.status(500).json({ message: "Failed to export inventory Excel" });
  }
}

async function exportStockAdjustmentsExcel(req, res) {
  try {
    const tenantId = getTenantId(req);
    if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

    const scope = resolveInventoryScope(req);

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        name: true,
        countryCode: true,
        currencyCode: true,
        timezone: true,
      },
    });

    const q = cleanString(req.query.q);
    const type = normalizeAdjustmentType(req.query.type);

    const range = tenantDateRange({
      from: req.query.from,
      to: req.query.to,
      tenant,
    });

    const timezone = range.timezone;
    const start = range.start;
    const end = range.end;

    const where = {
      tenantId,
      createdAt: { gte: start, lte: end },
      ...(scope.mode === "SINGLE_BRANCH" && scope.branchId ? { branchId: scope.branchId } : {}),
    };

    if (type) where.type = type;

    if (q) {
      where.product = {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { sku: { contains: q, mode: "insensitive" } },
          { serial: { contains: q, mode: "insensitive" } },
          { barcode: { contains: q, mode: "insensitive" } },
        ],
      };
    }

    const rows = await prisma.stockAdjustment.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 10000,
      select: {
        id: true,
        branchId: true,
        type: true,
        delta: true,
        beforeQty: true,
        afterQty: true,
        note: true,
        createdAt: true,
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
            barcode: true,
            category: true,
          },
        },
        branch: {
          select: {
            name: true,
            code: true,
          },
        },
        createdBy: { select: { name: true } },
      },
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Storvex";
    workbook.created = new Date();

    const ws = workbook.addWorksheet("Stock History");
    ws.properties.defaultRowHeight = 20;
    ws.views = [{ state: "frozen", ySplit: 1 }];

    makeWorkbookHeaderRow(ws, [
      "Date",
      "Branch",
      "Product",
      "SKU",
      "Barcode",
      "Category",
      "Type",
      "Delta",
      "Before Qty",
      "After Qty",
      "Changed By",
      "Note",
    ]);

    for (const row of rows) {
      ws.addRow([
        row.createdAt ? formatTenantDateTime(row.createdAt, timezone) : "",
        row.branch?.code || row.branch?.name || "",
        row.product?.name || "",
        row.product?.sku || "",
        row.product?.barcode || "",
        row.product?.category || "",
        row.type || "",
        Number(row.delta || 0),
        Number(row.beforeQty || 0),
        Number(row.afterQty || 0),
        row.createdBy?.name || "System",
        row.note || "",
      ]);
    }

    ws.insertRow(1, [
      tenant?.name ? `${tenant.name} Stock History Export` : "Stock History Export",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      `Generated ${formatTenantDateTime(new Date(), timezone)}`,
    ]);
    ws.mergeCells("A1:K1");
    ws.getCell("A1").font = { bold: true, size: 14 };
    ws.getCell("A1").alignment = { vertical: "middle" };
    ws.getCell("L1").font = { italic: true, size: 10 };
    ws.getRow(1).height = 22;

    styleDataRows(ws);
    autosizeWorksheet(ws);

    const filename = `storvex-stock-history-${isoDate(new Date())}.xlsx`;

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    await workbook.xlsx.write(res);
    return res.end();
  } catch (err) {
    if (handleBranchError(res, err)) return;

    console.error("exportStockAdjustmentsExcel error:", err);
    return res.status(500).json({ message: "Failed to export stock history Excel" });
  }
}



async function listProductImages(req, res) {
  const tenantId = getTenantId(req);

  if (!tenantId) {
    return res.status(401).json({
      message: "Unauthorized",
    });
  }

  const productId = req.params.id;

  try {
    await ensureProductForTenant(
      tenantId,
      productId,
      {
        id: true,
      },
    );

    const images =
      await prisma.productImage.findMany({
        where: {
          tenantId,
          productId,
        },
        orderBy: [
          {
            isPrimary: "desc",
          },
          {
            sortOrder: "asc",
          },
          {
            createdAt: "asc",
          },
        ],
        select: {
          id: true,
          url: true,
          key: true,
          altText: true,
          sortOrder: true,
          isPrimary: true,
          imageType: true,
          sourceImageId: true,
          isMarketplaceApproved: true,
          approvedAt: true,
          studioVersion: true,
          width: true,
          height: true,
          sizeBytes: true,
          mimeType: true,
          thumbnailUrl: true,
          thumbnailKey: true,
          thumbnailWidth: true,
          thumbnailHeight: true,
          thumbnailSizeBytes: true,
          backgroundColor: true,
          processingProvider: true,
          processedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });

    const safeImages =
      await serializeOwnerProductImages(
        images,
      );

    return res.json({
      images: safeImages,
      count: safeImages.length,
    });
  } catch (error) {
    if (
      error?.code ===
      "PRODUCT_NOT_FOUND"
    ) {
      return res.status(404).json({
        message: "Product not found",
      });
    }

    console.error(
      "listProductImages error:",
      error,
    );

    return res.status(500).json({
      message:
        "Failed to load product images",
    });
  }
}

async function deleteProductImage(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);

  if (!tenantId) {
    return res.status(401).json({
      message: "Unauthorized",
    });
  }

  const productId = req.params.id;
  const imageId = req.params.imageId;

  const activeBranchId =
    getActiveBranchId(req);

  try {
    const product =
      await ensureProductForTenant(
        tenantId,
        productId,
        {
          id: true,
          name: true,
          marketplaceStatus: true,
        },
      );

    const existing =
      await prisma.productImage.findFirst({
        where: {
          id: imageId,
          tenantId,
          productId,
        },
        select: {
          id: true,
          key: true,
          thumbnailKey: true,
          reviewKey: true,
            reviewThumbnailKey: true,
            isPrimary: true,
          imageType: true,
        },
      });

    if (!existing) {
      return res.status(404).json({
        message: "Image not found",
      });
    }

    if (
      existing.imageType === "ORIGINAL"
    ) {
      const cleanedDependants =
        await prisma.productImage.count({
          where: {
            tenantId,
            productId,
            imageType: "CLEANED",
            sourceImageId: existing.id,
          },
        });

      if (cleanedDependants > 0) {
        return res.status(409).json({
          message:
            "Remove this image's cleaned versions before deleting the original",
          code:
            "ORIGINAL_IMAGE_HAS_CLEANED_VERSIONS",
          cleanedImageCount:
            cleanedDependants,
        });
      }
    }

    await prisma.$transaction(
      async (tx) => {
        await tx.productImage.delete({
          where: {
            id: imageId,
          },
        });

        if (existing.isPrimary) {
          const nextImage =
            await tx.productImage.findFirst({
              where: {
                tenantId,
                productId,
              },
              orderBy: [
                {
                  sortOrder: "asc",
                },
                {
                  createdAt: "asc",
                },
              ],
              select: {
                id: true,
              },
            });

          if (nextImage) {
            await tx.productImage.update({
              where: {
                id: nextImage.id,
              },
              data: {
                isPrimary: true,
              },
            });
          }
        }

        await writeAuditLog(tx, {
          tenantId,
          userId,
          branchId: activeBranchId,
          entity: "PRODUCT",
          entityId: product.id,
          action:
            INVENTORY_AUDIT_ACTIONS
              .PRODUCT_UPDATED,
          metadata: {
            branchId: activeBranchId,
            name: product.name,
            imageRemoved: true,
            marketplaceStatus:
              product.marketplaceStatus,
          },
        });
      },
    );

    const storageObjects =
      existing.imageType === "CLEANED"
        ? [
            {
              key: existing.key,
              visibility:
                STORAGE_VISIBILITY.PUBLIC,
            },
            {
              key:
                existing.thumbnailKey,
              visibility:
                STORAGE_VISIBILITY.PUBLIC,
            },
            {
              key:
                existing.reviewKey,
              visibility:
                STORAGE_VISIBILITY.PRIVATE,
            },
            {
              key:
                existing.reviewThumbnailKey,
              visibility:
                STORAGE_VISIBILITY.PRIVATE,
            },
          ]
        : [
            {
              key: existing.key,
              visibility:
                STORAGE_VISIBILITY.PRIVATE,
            },
            {
              key:
                existing.thumbnailKey,
              visibility:
                STORAGE_VISIBILITY.PRIVATE,
            },
          ];

    const uniqueStorageObjects = [];
    const storageFingerprints =
      new Set();

    for (const storageObject of storageObjects) {
      const objectKey =
        String(
          storageObject.key || "",
        ).trim();

      if (!objectKey) continue;

      const fingerprint =
        `${storageObject.visibility}:${objectKey}`;

      if (
        storageFingerprints.has(
          fingerprint,
        )
      ) {
        continue;
      }

      storageFingerprints.add(
        fingerprint,
      );

      uniqueStorageObjects.push({
        key: objectKey,
        visibility:
          storageObject.visibility,
      });
    }

    for (
      const storageObject
      of uniqueStorageObjects
    ) {
      try {
        await deleteObject(
          storageObject.key,
          {
            visibility:
              storageObject.visibility,
          },
        );
      } catch (storageError) {
        console.error(
          "deleteProductImage object cleanup failed:",
          storageObject.key,
          storageObject.visibility,
          storageError?.message ||
            storageError,
        );
      }
    }

    await invalidatePublicProductsCache();

    return res.json({
      message: "Image removed",
    });
  } catch (error) {
    if (
      error?.code ===
      "PRODUCT_NOT_FOUND"
    ) {
      return res.status(404).json({
        message: "Product not found",
      });
    }

    console.error(
      "deleteProductImage error:",
      error,
    );

    return res.status(500).json({
      message:
        "Failed to remove product image",
    });
  }
}

async function setPrimaryProductImage(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  const productId = req.params.id;
  const imageId = req.params.imageId;
  const activeBranchId = getActiveBranchId(req);

  try {
    const product = await ensureProductForTenant(tenantId, productId, {
      id: true,
      name: true,
      marketplaceStatus: true,
    });

    const existing = await prisma.productImage.findFirst({
      where: { id: imageId, tenantId, productId },
      select: { id: true },
    });

    if (!existing) return res.status(404).json({ message: "Image not found" });

    const updated = await prisma.$transaction(async (tx) => {
      await tx.productImage.updateMany({
        where: { tenantId, productId },
        data: { isPrimary: false },
      });

      const image = await tx.productImage.update({
        where: { id: imageId },
        data: { isPrimary: true },
        select: {
          id: true,
          url: true,
          key: true,
          altText: true,
          sortOrder: true,
          isPrimary: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await writeAuditLog(tx, {
        tenantId,
        userId,
        branchId: activeBranchId,
        entity: "PRODUCT",
        entityId: product.id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_UPDATED,
        metadata: {
          branchId: activeBranchId,
          name: product.name,
          primaryImageUpdated: true,
          marketplaceStatus: product.marketplaceStatus,
        },
      });

      return image;
    });

    await invalidatePublicProductsCache();

    return res.json({
      image:
        await serializeOwnerProductImage(
          updated,
        ),
    });
  } catch (err) {
    if (err?.code === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }

    console.error("setPrimaryProductImage error:", err);
    return res.status(500).json({ message: "Failed to set primary image" });
  }
}

async function updateProductListingDraft(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  if (!requireMarketplaceListingOwner(req, res)) {
    return;
  }

  const productId = req.params.id;
  const activeBranchId = getActiveBranchId(req);

  try {
    const businessCategory = await getTenantBusinessCategory(tenantId);
    if (!businessCategory) {
      return res.status(409).json({
        code: "MARKETPLACE_BUSINESS_CATEGORY_REQUIRED",
        message: "A supported business category must be configured during onboarding before preparing or publishing a Marketplace listing.",
      });
    }

    const product = await ensureProductForTenant(tenantId, productId, {
      id: true,
      name: true,
      isActive: true,
      category: true,
      sellPrice: true,
      marketplaceStatus: true,
      marketplaceTitle: true,
      marketplaceDescription: true,
      marketplacePrice: true,
      marketplaceSalePrice: true,
      marketplaceSaleStartsAt: true,
      marketplaceSaleEndsAt: true,
      marketplaceCategory: true,
      marketplaceSubcategory: true,
      marketplaceLeafCategory: true,
      marketplaceAttributes: true,
      marketplaceSlug: true,
    });

    const listing = normalizeListingInput(
      req.body || {},
      product,
      businessCategory,
    );
    const nextSlug = resolveMarketplaceListingSlug({
      body: req.body || {},
      product,
      title: listing.marketplaceTitle,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.product.update({
        where: { id: product.id },
        data: {
          marketplaceTitle: listing.marketplaceTitle,
          marketplaceDescription: listing.marketplaceDescription,
          marketplacePrice:
            Number.isFinite(
              listing.marketplacePrice,
            )
              ? listing.marketplacePrice
              : null,
          marketplaceSalePrice:
            listing.marketplaceSalePrice,
          marketplaceSaleStartsAt:
            listing.marketplaceSaleStartsAt,
          marketplaceSaleEndsAt:
            listing.marketplaceSaleEndsAt,
          marketplaceCategory:
            listing.marketplaceCategory,
          marketplaceSubcategory:
            listing.marketplaceSubcategory,
          marketplaceLeafCategory:
            listing.marketplaceLeafCategory,
          marketplaceAttributes:
            listing.marketplaceAttributes,
          marketplaceSlug: nextSlug,
          marketplaceStatus:
            product.marketplaceStatus === "PUBLISHED"
              ? "PUBLISHED"
              : "DRAFT",
        },
        select: productSelect(),
      });

      await writeAuditLog(tx, {
        tenantId,
        userId,
        branchId: activeBranchId,
        entity: "PRODUCT",
        entityId: product.id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_UPDATED,
        metadata: {
          branchId: activeBranchId,
          name: product.name,
          marketplaceDraftUpdated: true,
          businessCategory,
        },
      });

      return row;
    });

    if (
      product.marketplaceStatus === "PUBLISHED"
    ) {
      await invalidatePublicProductsCache();
    }

    return res.json({ product: updated });
  } catch (err) {
    if (err?.code === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }

    if (err?.code === "INVALID_MARKETPLACE_SLUG") {
      return res.status(400).json({ message: err.message, code: err.code });
    }

    if (isMarketplaceSlugUniqueConflict(err)) {
      return res.status(409).json({
        message: "Listing link already exists. Choose a different listing slug.",
        code: "MARKETPLACE_SLUG_CONFLICT",
      });
    }

    console.error("updateProductListingDraft error:", err);
    return res.status(500).json({ message: "Failed to update listing details" });
  }
}


// MP04: Read-only readiness for saved listings; publication still revalidates.
async function getSavedListingReadiness(db, tenantId, ids) {
  const tenant = await db.tenant.findUnique({where:{id:tenantId},select:{shopType:true}});
  const category = normalizeBusinessCategory(tenant?.shopType);
  const products = await db.product.findMany({where:{tenantId,id:{in:ids}},select:{id:true,name:true,isActive:true,category:true,sellPrice:true,marketplaceTitle:true,marketplaceDescription:true,marketplacePrice:true,marketplaceSalePrice:true,marketplaceSaleStartsAt:true,marketplaceSaleEndsAt:true,marketplaceCategory:true,marketplaceSubcategory:true,marketplaceLeafCategory:true,marketplaceAttributes:true,marketplaceSlug:true}});
  const images = await db.productImage.groupBy({by:['productId'],where:{tenantId,productId:{in:ids},imageType:'CLEANED',isMarketplaceApproved:true},_count:{_all:true}});
  const counts = new Map(images.map(x=>[x.productId,x._count._all]));
  return new Map(products.map(product=>[product.id,category ? listingValidationErrors({product,approvedImageCount:counts.get(product.id)||0,listing:normalizeListingInput({},product,category)}) : ['Configure a supported business category before publishing']]));
}

async function publishProductListing(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  if (!requireMarketplaceListingOwner(req, res)) {
    return;
  }

  const productId = req.params.id;
  const activeBranchId = getActiveBranchId(req);

  try {
    const businessCategory = await getTenantBusinessCategory(tenantId);
    if (!businessCategory) {
      return res.status(409).json({
        code: "MARKETPLACE_BUSINESS_CATEGORY_REQUIRED",
        message: "A supported business category must be configured during onboarding before preparing or publishing a Marketplace listing.",
      });
    }

    const product = await ensureProductForTenant(tenantId, productId, {
      id: true,
      name: true,
      isActive: true,
      category: true,
      sellPrice: true,
      marketplaceTitle: true,
      marketplaceDescription: true,
      marketplacePrice: true,
      marketplaceSalePrice: true,
      marketplaceSaleStartsAt: true,
      marketplaceSaleEndsAt: true,
      marketplaceCategory: true,
      marketplaceSubcategory: true,
      marketplaceLeafCategory: true,
      marketplaceAttributes: true,
      marketplaceSlug: true,
    });

    const approvedImageCount =
      await prisma.productImage.count({
        where: {
          tenantId,
          productId,
          imageType: "CLEANED",
          isMarketplaceApproved: true,
        },
      });

    const listing = normalizeListingInput(
      req.body || {},
      product,
      businessCategory,
    );

    const errors = listingValidationErrors({
      product,
      approvedImageCount,
      listing,
    });

    if (errors.length) {
      return res.status(400).json({
        message: errors[0],
        code: "MARKETPLACE_PUBLISH_BLOCKED",
        errors,
      });
    }

    const nextSlug = resolveMarketplaceListingSlug({
      body: req.body || {},
      product,
      title: listing.marketplaceTitle,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.product.update({
        where: { id: product.id },
        data: {
          marketplaceTitle: listing.marketplaceTitle,
          marketplaceDescription: listing.marketplaceDescription,
          marketplacePrice:
            listing.marketplacePrice,
          marketplaceSalePrice:
            listing.marketplaceSalePrice,
          marketplaceSaleStartsAt:
            listing.marketplaceSaleStartsAt,
          marketplaceSaleEndsAt:
            listing.marketplaceSaleEndsAt,
          marketplaceCategory:
            listing.marketplaceCategory,
          marketplaceSubcategory:
            listing.marketplaceSubcategory,
          marketplaceLeafCategory:
            listing.marketplaceLeafCategory,
          marketplaceAttributes:
            listing.marketplaceAttributes,
          marketplaceSlug: nextSlug,
          marketplaceStatus: "PUBLISHED",
          marketplacePublishedAt: new Date(),
          marketplaceUnpublishedAt: null,
        },
        select: productSelect(),
      });

      await writeAuditLog(tx, {
        tenantId,
        userId,
        branchId: activeBranchId,
        entity: "PRODUCT",
        entityId: product.id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_UPDATED,
        metadata: {
          branchId: activeBranchId,
          name: product.name,
          marketplacePublished: true,
          businessCategory,
          approvedImageCount,
        },
      });

      return row;
    });

    await invalidatePublicProductsCache();

    return res.json({
      message: "Product listing published",
      product: updated,
    });
  } catch (err) {
    if (err?.code === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }

    if (err?.code === "INVALID_MARKETPLACE_SLUG") {
      return res.status(400).json({ message: err.message, code: err.code });
    }

    if (isMarketplaceSlugUniqueConflict(err)) {
      return res.status(409).json({
        message: "Listing link already exists. Choose a different listing slug.",
        code: "MARKETPLACE_SLUG_CONFLICT",
      });
    }

    console.error("publishProductListing error:", err);
    return res.status(500).json({ message: "Failed to publish product" });
  }
}

async function unpublishProductListing(req, res) {
  const tenantId = getTenantId(req);
  const userId = getUserId(req);
  if (!tenantId) return res.status(401).json({ message: "Unauthorized" });

  if (!requireMarketplaceListingOwner(req, res)) {
    return;
  }

  const productId = req.params.id;
  const activeBranchId = getActiveBranchId(req);

  try {
    const product = await ensureProductForTenant(tenantId, productId, {
      id: true,
      name: true,
      marketplaceStatus: true,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.product.update({
        where: { id: product.id },
        data: {
          marketplaceStatus: "UNPUBLISHED",
          marketplaceUnpublishedAt: new Date(),
        },
        select: productSelect(),
      });

      await writeAuditLog(tx, {
        tenantId,
        userId,
        branchId: activeBranchId,
        entity: "PRODUCT",
        entityId: product.id,
        action: INVENTORY_AUDIT_ACTIONS.PRODUCT_UPDATED,
        metadata: {
          branchId: activeBranchId,
          name: product.name,
          marketplaceUnpublished: true,
        },
      });

      return row;
    });

    await invalidatePublicProductsCache();

    return res.json({
      message: "Product listing removed",
      product: updated,
    });
  } catch (err) {
    if (err?.code === "PRODUCT_NOT_FOUND") {
      return res.status(404).json({ message: "Product not found" });
    }

    console.error("unpublishProductListing error:", err);
    return res.status(500).json({ message: "Failed to unpublish product" });
  }
}

module.exports = {
  getProductCategories,
  getProducts,
  searchProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  activateProduct,

  listProductImages,
  deleteProductImage,
  setPrimaryProductImage,
  updateProductListingDraft,
  updateMarketplaceDraft: updateProductListingDraft,
  publishProductListing,
  getSavedListingReadiness,
  publishToMarketplace: publishProductListing,
  unpublishProductListing,
  unpublishFromMarketplace: unpublishProductListing,

  adjustStock,
  listStockAdjustments,
  listAllStockAdjustments,
  getInventorySummary,
  reorderPdf,
  exportInventoryExcel,
  exportStockAdjustmentsExcel,
  resolveMarketplaceListingSlug,
  isMarketplaceSlugUniqueConflict,
};

// STORVEX_S06_OPENING_BALANCE_API

module.exports.establishOpeningBalance = async function (
  req,
  res
) {
  try {
    const tenantId = req.user?.tenantId;
    const userId = getUserId(req);

    if (!tenantId || !userId ||
        req.user?.isOwner !== true) {
      return res.status(403).json({
        code: "OWNER_AUTHORITY_REQUIRED",
        message: "Owner access is required."
      });
    }

    const costing = (
      await import("./inventoryCostTransaction.cjs")
    ).default;

    if (!costing.COSTING_ACTIVE) {
      return res.status(409).json({
        code: "HISTORICAL_COSTING_NOT_ACTIVE",
        message: "Historical inventory costing is not available yet."
      });
    }

    const activeBranch =
      await ensureWritableBranchAccessOrThrow(req);

    const productId = String(req.params.id || "").trim();

    const {
      unitCost,
      evidenceReference,
      expectedQuantity
    } = req.body || {};

    if (
      !productId ||
      typeof unitCost !== "string" ||
      !/^[0-9]+(?:[.][0-9]{1,6})?$/.test(unitCost) ||
      typeof evidenceReference !== "string" ||
      !evidenceReference.trim() ||
      evidenceReference.trim().length > 250 ||
      !Number.isSafeInteger(expectedQuantity) ||
      expectedQuantity < 0 ||
      expectedQuantity > 2147483647
    ) {
      return res.status(400).json({
        code: "INVALID_OPENING_COST_EVIDENCE",
        message: "Enter a valid opening cost, quantity and evidence reference."
      });
    }

    const result = await prisma.$transaction(
      async tx => {
        const product = await tx.product.findFirst({
          where: {
            id: productId,
            tenantId,
            isActive: true
          },
          select: { id: true }
        });

        if (!product) {
          throw new Error("PRODUCT_NOT_FOUND");
        }

        return costing.openBalance(
          tx,
          {
            tenantId,
            branchId: activeBranch.id,
            productId: product.id
          },
          {
            actor: {
              tenantId,
              userId,
              isOwner: true
            },
            unitCost,
            expectedQuantity,
            evidenceReference: evidenceReference.trim(),
            auditAction: INVENTORY_AUDIT_ACTIONS.PRODUCT_CREATED
          }
        );
      },
      {
        maxWait: 10000,
        timeout: 20000
      }
    );

    return res.status(201).json({
      message: "Opening inventory value established",
      ...result
    });

  } catch (err) {
    if (handleBranchError(res, err)) return;

    const code = String(err?.message || "");

    if (code === "PRODUCT_NOT_FOUND" ||
        code === "COSTED_INVENTORY_NOT_FOUND") {
      return res.status(404).json({
        message: "Product stock not found at this branch."
      });
    }

    if (code === "OWNER_AUTHORITY_REQUIRED") {
      return res.status(403).json({
        code,
        message: "Owner access is required."
      });
    }

    if ([
      "OPENING_BALANCE_ALREADY_ESTABLISHED",
      "OPENING_QUANTITY_CHANGED",
      "OPENING_COST_CONFLICT"
    ].includes(code)) {
      return res.status(409).json({
        code,
        message: "Inventory changed or its opening value is already established. Refresh stock details."
      });
    }

    console.error("establishOpeningBalance error:", err);

    return res.status(500).json({
      message: "Opening inventory value could not be established."
    });
  }
};


// STORVEX_C01_CORRECTIONS_HTTP


function correctionCapabilities(req) {
  const owner =
    req.user?.isOwner === true &&
    req.user?.role === "OWNER";

  const adjust =
    owner ||
    hasDbPermission(req,"INVENTORY_ADJUST");

  const edit =
    owner ||
    hasDbPermission(req,"INVENTORY_EDIT");

  return {
    owner,
    canRequest: adjust,
    canRequestSellingPrice: adjust && edit,
    canRequestPurchaseCost: owner,
    canApprove: owner && adjust
  };
}

async function correctionHttpContext(req,decision=false) {

  const tenantId=getTenantId(req);
  const userId=getUserId(req);

  if (!tenantId || !userId) {
    throw new Error("CORRECTION_FORBIDDEN");
  }

  if (
    decision &&
    !(
      req.user?.isOwner===true &&
      req.user?.role==="OWNER"
    )
  ) {
    throw new Error("CORRECTION_OWNER_REQUIRED");
  }

  // Reuse the existing server-side branch authorization.
  const branch=await ensureWritableBranchAccessOrThrow(req);

  if (!branch?.id) {
    throw new Error("CORRECTION_BRANCH_FORBIDDEN");
  }

  return {
    scope:{
      tenantId,
      branchId:branch.id
    },
    actor:{
      tenantId,
      userId,
      role:req.user?.role,
      isOwner:req.user?.isOwner===true,
      allowedBranchIds:[branch.id],
      canRequest:correctionCapabilities(req).canRequest
    }
  };
}

function correctionHttpError(res,error) {
  if (handleBranchError(res,error)) return;

  const code=String(error?.message||"");

  const forbidden=[
    "CORRECTION_FORBIDDEN",
    "CORRECTION_OWNER_REQUIRED",
    "CORRECTION_BRANCH_FORBIDDEN"
  ];

  const conflict=[
    "CORRECTION_STALE_VALUE",
    "CORRECTION_ALREADY_DECIDED",
    "CORRECTION_RESERVED_STOCK",
    "CORRECTION_NO_CHANGE",
    "CORRECTION_CONFLICT",
    "CORRECTION_PRODUCT_CONFLICT",
    "CORRECTION_ORIGINAL_TRANSACTION_REQUIRED",
    "HISTORICAL_COSTING_NOT_ACTIVE",
    "OPENING_COST_EVIDENCE_REQUIRED",
    "INSUFFICIENT_AVAILABLE_STOCK"
  ];

  if (forbidden.includes(code)) {
    return res.status(403).json({
      code,message:"You are not authorized for this correction."
    });
  }

  if ([
    "CORRECTION_NOT_FOUND",
    "CORRECTION_PRODUCT_NOT_FOUND"
  ].includes(code)) {
    return res.status(404).json({
      code,message:"Correction or product not found."
    });
  }

  if (conflict.includes(code)) {
    return res.status(409).json({
      code,message:"Review the current inventory and correction details."
    });
  }

  if (
    error?.code==="P2002" ||
    (
      error?.code==="P2010" &&
      error?.meta?.code==="23505"
    )
  ) {
    return res.status(409).json({
      code:"CORRECTION_ALREADY_PENDING",
      message:"A correction is already pending for this product."
    });
  }

  if (
    code.startsWith("INVALID_CORRECTION_") ||
    [
      "CORRECTION_EVIDENCE_REQUIRED",
      "PRICE_PRECISION_UNSUPPORTED",
      "INVALID_COST_PRECISION",
      "COST_OVERFLOW"
    ].includes(code)
  ) {
    return res.status(400).json({
      code,message:"Check the correction values and supporting details."
    });
  }

  console.error("Inventory correction error:",error?.code||code);

  return res.status(500).json({
    message:"Unable to complete the correction request."
  });
}

module.exports.submitCorrection=async function(req,res) {
  try {
    const {actor,scope}=await correctionHttpContext(req);
    const service=(
      await import("./inventoryCorrections.cjs")
    ).default;

    if (
      req.body?.kind==="SELLING_PRICE" &&
      actor.isOwner!==true &&
      !hasDbPermission(req,"INVENTORY_EDIT")
    ) {
      throw new Error("CORRECTION_FORBIDDEN");
    }

    const result=await prisma.$transaction(
      tx=>service.submit(tx,actor,scope,req.body||{}),
      {maxWait:10000,timeout:20000}
    );

    return res.status(201).json(result);
  } catch(error) {
    return correctionHttpError(res,error);
  }
};

module.exports.decideCorrection=async function(req,res) {
  try {
    const {actor,scope}=await correctionHttpContext(req,true);
    const service=(
      await import("./inventoryCorrections.cjs")
    ).default;

    const result=await prisma.$transaction(
      tx=>service.decide(tx,actor,scope,{
        id:req.params.id,
        decision:req.body?.decision,
        note:req.body?.note,
        acquisitionUnitCost:req.body?.acquisitionUnitCost,
        evidenceReference:req.body?.evidenceReference
      }),
      {maxWait:10000,timeout:20000}
    );

    if (result.status==="APPLIED") {
      try {
        await invalidatePublicProductsCache();
      } catch(error) {
        // The correction has already committed.
        // Do not report a committed decision as rolled back.
        console.error("Correction cache invalidation failed");
      }
    }

    return res.json(result);
  } catch(error) {
    return correctionHttpError(res,error);
  }
};

module.exports.listCorrections=async function(req,res) {
  try {
    const {actor,scope}=await correctionHttpContext(req);

    const canViewCosts=
      actor.isOwner===true && actor.role==="OWNER";

    const status=String(req.query?.status||"").toUpperCase();
    const kind=String(req.query?.kind||"").toUpperCase();
    const q=String(req.query?.q||"").trim().slice(0,100);

    if (
      status &&
      !["PENDING","APPLIED","REJECTED","RECORDED"].includes(status)
    ) {
      throw new Error("INVALID_CORRECTION_STATUS");
    }

    if (
      kind &&
      !["STOCK_QUANTITY","SELLING_PRICE","PURCHASE_COST"].includes(kind)
    ) {
      throw new Error("INVALID_CORRECTION_KIND");
    }

    const {pagination,listPage}=require("./inventoryCorrectionListing.cjs");
    const {size,offset}=pagination(req.query);

    const data=await prisma.$transaction(async tx=>{
      const {page,total,nextOffset}=await listPage(tx,{
        scope,canViewCosts,status,kind,q,size,offset
      });

      const counts=await tx.$queryRaw`
        SELECT status,count(*)::integer AS count
        FROM "InventoryCorrectionRequest"
        WHERE "tenantId"=${scope.tenantId}
          AND "branchId"=${scope.branchId}
          AND (${canViewCosts} OR kind<>'PURCHASE_COST')
        GROUP BY status
      `;


      // Reuse the established product selection contract,
      // which includes the actual stored inventory images.
      const products=await tx.product.findMany({
        where:{
          tenantId:scope.tenantId,
          id:{in:[...new Set(page.map(row=>row.productId))]}
        },
        select:{id:true,images:productSelect().images}
      });

      const byId=new Map(
        products.map(product=>[product.id,product])
      );

      const visible=await Promise.all(page.map(async row=>{
        const product=byId.get(row.productId);

        const safeRow={
          ...row,
          images:await serializeOwnerProductImages(product?.images || []),
          imageUrl:product?.imageUrl || null
        };

        if (!canViewCosts) {
          delete safeRow.acquisitionUnitCost;
          delete safeRow.evidenceReference;

          // Owner decision notes may contain cost evidence.
          delete safeRow.decisionNote;
        }

        return safeRow;
      }));

      return {
        requests:visible,
        nextOffset,total,pageSize:size,offset,
        counts:Object.assign(
          {PENDING:0,APPLIED:0,REJECTED:0},
          Object.fromEntries(counts.map(
            row=>[row.status,row.count]
          ))
        ),
        ...correctionCapabilities(req),
        canViewCosts
      };
    });

    res.setHeader("Cache-Control","private, no-store");

    return res.json(data);
  } catch(error) {
    return correctionHttpError(res,error);
  }
};
