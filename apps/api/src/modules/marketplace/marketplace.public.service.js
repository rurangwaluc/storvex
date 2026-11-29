const prisma = require("../../config/database");
const mp07Settings = require('../store/marketplaceStoreSettings.service');
const { scheduleAllows: mp07ScheduleAllows } = require('../store/marketplaceStoreSettings.contract');
const { requireMarket } = require("../../config/markets");
const {
  signGetUrl,
} = require("../../lib/storage/objectStorage");
const {
  findCatalogueRow,
  marketplaceCategoryDescendantSlugs,
  normalizeCatalogueToken,
  publicMarketplaceCatalogue,
  resolveMarketplaceCategoryPath,
} = require("./marketplace.catalogue");
const {
  sanitizePublicMarketplaceAttributes,
} = require("./marketplace.public.attributes");

const DEFAULT_PAGE_SIZE = 24;
const MAX_PAGE_SIZE = 60;

function cleanString(value, maxLength = 200) {
  const result = String(value || "").trim();
  return result ? result.slice(0, maxLength) : null;
}

async function resolveMarketplaceLogoUrl(tenant) {
  const existingUrl = cleanString(
    tenant?.logoUrl,
    2000,
  );

  if (existingUrl) {
    return existingUrl;
  }

  const logoKey = cleanString(
    tenant?.logoKey,
    2000,
  );

  if (!logoKey) {
    return null;
  }

  try {
    return await signGetUrl(
      logoKey,
      3600,
    );
  } catch (error) {
    console.error(
      "Failed to sign Marketplace business logo:",
      error?.message || error,
    );

    return null;
  }
}

async function attachMarketplaceLogoUrls(
  sellers,
  {details=false} = {},
) {
  const rows = Array.isArray(sellers)
    ? sellers
    : [];

  const settingsByTenant = await mp07Settings.readBatch(rows.map(s=>s?.tenantId));
  await Promise.all(
    rows.map(async (seller) => {
      if (!seller?.tenant) {
        return;
      }

      seller.tenant.logoUrl =
        await resolveMarketplaceLogoUrl(
          seller.tenant,
        );
      const settings=settingsByTenant.get(seller.tenantId);
      if (settings) {
        seller.temporarilyClosed = Boolean(seller.temporarilyClosed) || !mp07ScheduleAllows(settings.configuration, seller.tenant.timezone);
        if (details) seller.mp07Public = await mp07Settings.publicFields(settings,seller.tenant.timezone);
      }
    }),
  );

  return rows;
}

function safeInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isFinite(parsed)) return fallback;

  return Math.max(min, Math.min(max, parsed));
}

function normalizeList(value) {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => cleanString(item, 120))
    .filter(Boolean)
    .filter((item, index, items) => items.indexOf(item) === index);
}

function calculateAvailableQuantity(rows) {
  if (!Array.isArray(rows)) return 0;

  return rows.reduce((total, row) => {
    const onHand = Math.max(0, Number(row?.qtyOnHand || 0));
    const reserved = Math.max(0, Number(row?.qtyReserved || 0));

    return total + Math.max(0, onHand - reserved);
  }, 0);
}

function chooseApprovedImage(images) {
  const approved = Array.isArray(images)
    ? images.filter(
        (image) =>
          image?.isMarketplaceApproved === true &&
          String(image?.imageType || "").toUpperCase() === "CLEANED" &&
          cleanString(image?.url, 2000),
      )
    : [];

  approved.sort((a, b) => {
    if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) {
      return a.isPrimary ? -1 : 1;
    }

    return Number(a.sortOrder || 0) - Number(b.sortOrder || 0);
  });

  const image = approved[0] || null;

  if (!image) return null;

  return {
    url: image.url,
    altText: image.altText || null,
  };
}

function chooseApprovedImages(images) {
  const approved = Array.isArray(images)
    ? images.filter(
        (image) =>
          image?.isMarketplaceApproved === true &&
          String(image?.imageType || "").toUpperCase() ===
            "CLEANED" &&
          cleanString(image?.url, 2000),
      )
    : [];

  approved.sort((left, right) => {
    if (Boolean(left.isPrimary) !== Boolean(right.isPrimary)) {
      return left.isPrimary ? -1 : 1;
    }

    const sortDifference =
      Number(left.sortOrder || 0) -
      Number(right.sortOrder || 0);

    if (sortDifference !== 0) {
      return sortDifference;
    }

    return String(left.url || "").localeCompare(
      String(right.url || ""),
    );
  });

  return approved.map((image) => ({
    url: image.url,
    thumbnailUrl:
      image.thumbnailUrl || image.url,
    altText: image.altText || null,
    isPrimary: Boolean(image.isPrimary),
    width:
      Number(image.width || 0) || null,
    height:
      Number(image.height || 0) || null,
    thumbnailWidth:
      Number(image.thumbnailWidth || 0) ||
      null,
    thumbnailHeight:
      Number(image.thumbnailHeight || 0) ||
      null,
  }));
}

function activeMarketplacePricing(
  product,
  now = new Date(),
) {
  const regularPrice = Math.max(
    0,
    Number(
      product?.marketplacePrice ??
        product?.sellPrice ??
        0,
    ) || 0,
  );

  const rawSaleValue =
    product?.marketplaceSalePrice;

  const hasSalePrice =
    rawSaleValue !== null &&
    rawSaleValue !== undefined &&
    String(rawSaleValue).trim() !== "";

  const salePrice = hasSalePrice
    ? Number(rawSaleValue)
    : null;

  const validSalePrice =
    salePrice !== null &&
    Number.isFinite(salePrice) &&
    salePrice >= 0 &&
    salePrice < regularPrice;

  function parsedDate(value) {
    if (!value) {
      return {
        supplied: false,
        valid: true,
        date: null,
      };
    }

    const date = new Date(value);

    return {
      supplied: true,
      valid: !Number.isNaN(date.getTime()),
      date: Number.isNaN(date.getTime())
        ? null
        : date,
    };
  }

  const start = parsedDate(
    product?.marketplaceSaleStartsAt,
  );

  const end = parsedDate(
    product?.marketplaceSaleEndsAt,
  );

  const currentTime =
    now instanceof Date
      ? now
      : new Date(now);

  const validCurrentTime =
    !Number.isNaN(currentTime.getTime());

  const validSchedule =
    start.valid &&
    end.valid &&
    (
      !start.date ||
      !end.date ||
      end.date > start.date
    );

  const hasStarted =
    !start.date ||
    (
      validCurrentTime &&
      currentTime >= start.date
    );

  const hasNotEnded =
    !end.date ||
    (
      validCurrentTime &&
      currentTime <= end.date
    );

  const onSale =
    validSalePrice &&
    validSchedule &&
    validCurrentTime &&
    hasStarted &&
    hasNotEnded;

  return {
    regularPrice,
    salePrice: onSale ? salePrice : null,
    price: onSale ? salePrice : regularPrice,
    onSale,
    saleStartsAt: start.date
      ? start.date.toISOString()
      : null,
    saleEndsAt: end.date
      ? end.date.toISOString()
      : null,
  };
}

function marketplaceSubscriptionDate(value) {
  if (!value) return null;

  const date =
    value instanceof Date
      ? value
      : new Date(value);

  return Number.isNaN(date.getTime())
    ? null
    : date;
}

function isPublicMarketplaceSubscriptionVisible(
  subscription,
  now = new Date(),
) {
  if (!subscription) return false;

  const status = String(
    subscription.status || "",
  )
    .trim()
    .toUpperCase();

  const accessMode = String(
    subscription.accessMode || "",
  )
    .trim()
    .toUpperCase();

  if (
    status === "SUSPENDED" ||
    accessMode === "SUSPENDED"
  ) {
    return false;
  }

  const currentTime =
    now instanceof Date
      ? now
      : new Date(now);

  if (Number.isNaN(currentTime.getTime())) {
    return false;
  }

  const endDate =
    marketplaceSubscriptionDate(
      subscription.endDate,
    );

  const graceEndDate =
    marketplaceSubscriptionDate(
      subscription.graceEndDate,
    );

  if (
    status === "ACTIVE" &&
    ["TRIAL", "ACTIVE"].includes(
      accessMode,
    ) &&
    endDate &&
    endDate >= currentTime
  ) {
    return true;
  }

  return Boolean(
    graceEndDate &&
    graceEndDate >= currentTime,
  );
}

function serializePublicSeller(profile, tenant, counts = {}) {
  const market = requireMarket(tenant.countryCode);

  const area =
    cleanString(tenant.district, 120);

  const locality =
    cleanString(tenant.sector, 120);

  const currencyCode =
    cleanString(tenant.currencyCode, 16);

  const timezone =
    cleanString(tenant.timezone, 100);

  return {
    ...(profile.mp07Public || {}),
    slug: profile.publicSlug,
    name: profile.displayName || tenant.name,
    description: profile.description || null,
    logoUrl: tenant.logoUrl || null,
    customerPhone: cleanString(profile.customerPhone, 80),
    whatsappPhone: cleanString(profile.whatsappPhone, 80),
    whatsappAvailable: Boolean(cleanString(profile.whatsappPhone, 80)),
    temporarilyClosed: Boolean(profile.temporarilyClosed),
    pickupEnabled: Boolean(profile.pickupEnabled),
    deliveryEnabled: Boolean(profile.deliveryEnabled),

    market: {
      countryCode: market.countryCode,
      countryName: market.countryName,
      currencyCode,
      timezone,
      locale: market.locale,
      locationSchema: market.location.schema,
    },

    location: {
      countryCode: market.countryCode,
      area,
      locality,

      // Temporary compatibility aliases for the Rwanda Marketplace UI.
      district: area,
      sector: locality,
    },

    deliveryPolicy: profile.deliveryEnabled
      ? {
          defaultFee: Math.max(
            0,
            Number(profile.defaultDeliveryFee || 0),
          ),
          areas: normalizeList(profile.deliveryAreas),
        }
      : null,

    paymentMethods: normalizeList(profile.paymentMethods),
    productCount: Math.max(0, Number(counts.productCount || 0)),
    availableProductCount: Math.max(
      0,
      Number(counts.availableProductCount || 0),
    ),
  };
}


function normalizeMarketplaceCategory(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const MARKETPLACE_CATEGORY_CHILDREN = Object.freeze({
  electronics: Object.freeze([
    "electronics",
    "phone",
    "phones",
    "smartphone",
    "smartphones",
    "feature phone",
    "feature phones",
    "laptop",
    "laptops",
    "computer",
    "computers",
    "desktop",
    "desktops",
    "monitor",
    "monitors",
    "television",
    "televisions",
    "tv",
    "tvs",
    "tablet",
    "tablets",
    "accessory",
    "accessories",
    "charger",
    "chargers",
    "earphone",
    "earphones",
    "headphone",
    "headphones",
    "keyboard",
    "keyboards",
    "mouse",
    "mice",
    "printer",
    "printers",
  ]),

  hardware: Object.freeze([
    "hardware",
    "quincaillerie",
    "building material",
    "building materials",
    "tool",
    "tools",
    "plumbing",
    "lock",
    "locks",
    "screw",
    "screws",
    "paint",
    "cement",
  ]),

  "home and kitchen": Object.freeze([
    "home and kitchen",
    "home kitchen",
    "cookware",
    "cooking pot",
    "cooking pots",
    "sink",
    "sinks",
    "tile",
    "tiles",
    "cabinet",
    "cabinets",
    "kitchen appliance",
    "kitchen appliances",
  ]),

  lighting: Object.freeze([
    "lighting",
    "light",
    "lights",
    "bulb",
    "bulbs",
    "led bulb",
    "led bulbs",
    "ceiling light",
    "ceiling lights",
    "flood light",
    "flood lights",
    "solar light",
    "solar lights",
  ]),

  "spare parts": Object.freeze([
    "spare part",
    "spare parts",
    "screen",
    "screens",
    "battery",
    "batteries",
    "brake pad",
    "brake pads",
    "filter",
    "filters",
    "replacement part",
    "replacement parts",
  ]),
});

function normalizeMainMarketplaceCategory(value) {
  const normalized = normalizeMarketplaceCategory(value);

  if (normalized === "home kitchen") {
    return "home and kitchen";
  }

  if (
    normalized === "hardware quincaillerie" ||
    normalized === "quincaillerie"
  ) {
    return "hardware";
  }

  return normalized;
}

function isMainMarketplaceCategory(value) {
  const normalized = normalizeMainMarketplaceCategory(value);

  return Object.prototype.hasOwnProperty.call(
    MARKETPLACE_CATEGORY_CHILDREN,
    normalized,
  );
}

function productMatchesMarketplaceCategory(product, requestedCategory) {
  const requested =
    normalizeMainMarketplaceCategory(requestedCategory);

  if (!requested) return true;

  const productValues = [
    product?.marketplaceCategory,
    product?.category,
    product?.subcategory,
    product?.subcategoryOther,
    product?.marketplaceAttributes?.businessCategory,
    product?.marketplaceAttributes?.category,
    product?.marketplaceAttributes?.subcategory,
    product?.marketplaceAttributes?.subSubcategory,
    product?.marketplaceAttributes?.productType,
  ]
    .map(normalizeMainMarketplaceCategory)
    .filter(Boolean);

  if (!isMainMarketplaceCategory(requested)) {
    return productValues.includes(requested);
  }

  const children = MARKETPLACE_CATEGORY_CHILDREN[requested];

  return productValues.some((value) => children.includes(value));
}

function serializePublicProduct(product, seller) {
  const availableQuantity = calculateAvailableQuantity(
    product.branchInventory,
  );

  const images = chooseApprovedImages(
    product.images,
  );

  const image = images[0] || null;
  const pricing = activeMarketplacePricing(product);

  const categoryPath =
    resolveMarketplaceCategoryPath({
      category:
        product.marketplaceCategory ||
        product.category,
      subcategory:
        product.marketplaceSubcategory ||
        product.subcategory,
      leafCategory:
        product.marketplaceLeafCategory ||
        product.subcategoryOther,
      attributes:
        product.marketplaceAttributes,
    });

  if (!image) return null;

  return {
    slug: product.marketplaceSlug,
    seller: {
      slug: seller.publicSlug,
      name: seller.displayName || seller.tenant.name,
      logoUrl: seller.tenant.logoUrl || null,
      temporarilyClosed: Boolean(seller.temporarilyClosed),
    },
    title: product.marketplaceTitle || product.name,
    description: product.marketplaceDescription || null,
    price: pricing.price,
    regularPrice: pricing.regularPrice,
    salePrice: pricing.salePrice,
    onSale: pricing.onSale,
    saleStartsAt: pricing.saleStartsAt,
    saleEndsAt: pricing.saleEndsAt,
    currency: seller.tenant.currencyCode,
    category:
      categoryPath?.categoryLabel ||
      product.marketplaceCategory ||
      product.category ||
      null,
    categorySlug:
      categoryPath?.categorySlug ||
      null,
    subcategory:
      categoryPath?.subcategoryLabel ||
      product.marketplaceSubcategory ||
      product.subcategory ||
      null,
    subcategorySlug:
      categoryPath?.subcategorySlug ||
      null,
    leafCategory:
      categoryPath?.leafCategoryLabel ||
      product.marketplaceLeafCategory ||
      product.subcategoryOther ||
      null,
    leafCategorySlug:
      categoryPath?.leafCategorySlug ||
      null,
    categoryBreadcrumbs:
      categoryPath?.breadcrumbs || [],
    attributes: sanitizePublicMarketplaceAttributes(
      product.marketplaceAttributes,
    ),
    brand: cleanString(product.brand, 100) ||
      cleanString(sanitizePublicMarketplaceAttributes(
        product.marketplaceAttributes,
      )?.brand, 100) || null,
    // Only a public status is exposed, never raw stock or thresholds.
    stockStatus: seller.temporarilyClosed
      ? "unavailable"
      : availableQuantity === 0
        ? "out_of_stock"
        : Number.isInteger(product.minStockLevel) &&
            product.minStockLevel > 0 &&
            availableQuantity <= product.minStockLevel
          ? "low_stock"
          : "in_stock",
    image,
    images: images.slice(0, 4),
    availability: seller.temporarilyClosed
      ? "unavailable"
      : availableQuantity > 0
        ? "in_stock"
        : "out_of_stock",
    pickupEnabled: Boolean(seller.pickupEnabled),
    deliveryEnabled: Boolean(seller.deliveryEnabled),
  };
}

function publishedProductWhere(extra = {}) {
  return {
    isActive: true,
    marketplaceStatus: "PUBLISHED",
    marketplaceSlug: { not: null },
    images: {
      some: {
        isMarketplaceApproved: true,
        imageType: "CLEANED",
      },
    },
    ...extra,
  };
}

const publicProductSelect = {
  id: true,
  tenantId: true,
  name: true,
  sellPrice: true,
  brand: true,
  minStockLevel: true,
  category: true,
  subcategory: true,
  subcategoryOther: true,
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
  images: {
    where: {
      isMarketplaceApproved: true,
      imageType: "CLEANED",
    },
    orderBy: [
      { isPrimary: "desc" },
      { sortOrder: "asc" },
      { createdAt: "asc" },
    ],
    select: {
      url: true,
      thumbnailUrl: true,
      altText: true,
      isPrimary: true,
      sortOrder: true,
      imageType: true,
      isMarketplaceApproved: true,
      width: true,
      height: true,
      thumbnailWidth: true,
      thumbnailHeight: true,
    },
  },
  branchInventory: {
    select: {
      qtyOnHand: true,
      qtyReserved: true,
    },
  },
};

const publicSellerInclude = {
  tenant: {
    select: {
      id: true,
      name: true,
      logoUrl: true,
      logoKey: true,
      countryCode: true,
      currencyCode: true,
      timezone: true,
      district: true,
      sector: true,
      status: true,
      subscription: {
        select: {
          status: true,
          accessMode: true,
          endDate: true,
          graceEndDate: true,
        },
      },
    },
  },
};

async function findVisibleSeller(publicSlug) {
  const slug = cleanString(publicSlug, 72);

  if (!slug) return null;

  const seller =
    await prisma.marketplaceSellerProfile.findFirst({
      where: {
        publicSlug: slug,
        marketplaceEnabled: true,
        tenant: {
          status: "ACTIVE",
        },
      },
      include: publicSellerInclude,
    });

  if (!seller) return null;

  if (
    !isPublicMarketplaceSubscriptionVisible(
      seller.tenant?.subscription,
    )
  ) {
    return null;
  }

  await attachMarketplaceLogoUrls([
    seller,
  ], {details:true});

  return seller;
}

async function listPublicStores(query = {}) {
  const search = cleanString(
    query.search,
    100,
  );

  const area = cleanString(
    query.area ||
      query.district,
    100,
  );

  const requestedFulfilment = String(
    query.fulfilment || "",
  )
    .trim()
    .toLowerCase();

  const fulfilment = [
    "pickup",
    "delivery",
  ].includes(requestedFulfilment)
    ? requestedFulfilment
    : "";

  const openOnly =
    String(query.openOnly || "")
      .trim()
      .toLowerCase() === "true";

  const requestedSort = String(
    query.sort || "",
  )
    .trim()
    .toLowerCase();

  const sort = [
    "name",
    "newest",
    "products",
  ].includes(requestedSort)
    ? requestedSort
    : "name";

  const page = safeInteger(
    query.page,
    1,
    1,
    100000,
  );

  const limit = safeInteger(
    query.limit,
    DEFAULT_PAGE_SIZE,
    1,
    MAX_PAGE_SIZE,
  );

  const profiles =
    await prisma.marketplaceSellerProfile.findMany({
      where: {
        marketplaceEnabled: true,
        publicSlug: {
          not: null,
        },
        tenant: {
          status: "ACTIVE",
        },
        ...(openOnly
          ? {
              temporarilyClosed: false,
            }
          : {}),
        ...(fulfilment === "pickup"
          ? {
              pickupEnabled: true,
            }
          : {}),
        ...(fulfilment === "delivery"
          ? {
              deliveryEnabled: true,
            }
          : {}),
        ...(search
          ? {
              OR: [
                {
                  displayName: {
                    contains: search,
                    mode: "insensitive",
                  },
                },
                {
                  description: {
                    contains: search,
                    mode: "insensitive",
                  },
                },
                {
                  tenant: {
                    name: {
                      contains: search,
                      mode: "insensitive",
                    },
                  },
                },
              ],
            }
          : {}),
      },
      include: publicSellerInclude,
      orderBy:
        sort === "newest"
          ? [
              {
                createdAt: "desc",
              },
              {
                displayName: "asc",
              },
            ]
          : [
              {
                temporarilyClosed: "asc",
              },
              {
                displayName: "asc",
              },
              {
                createdAt: "desc",
              },
            ],
    });

  const subscriptionVisibleProfiles =
    profiles.filter((profile) =>
      isPublicMarketplaceSubscriptionVisible(
        profile.tenant?.subscription,
      ),
    );

  await attachMarketplaceLogoUrls(
    subscriptionVisibleProfiles,
  );

  const sellerIds =
    subscriptionVisibleProfiles.map(
      (profile) => profile.tenantId,
    );

  const products = sellerIds.length
    ? await prisma.product.findMany({
        where: publishedProductWhere({
          tenantId: {
            in: sellerIds,
          },
        }),
        select: {
          tenantId: true,
          branchInventory: {
            select: {
              qtyOnHand: true,
              qtyReserved: true,
            },
          },
        },
      })
    : [];

  const countsByTenant = new Map();

  for (const product of products) {
    const available =
      calculateAvailableQuantity(
        product.branchInventory,
      ) > 0;

    const counts =
      countsByTenant.get(
        product.tenantId,
      ) || {
        productCount: 0,
        availableProductCount: 0,
      };

    counts.productCount += 1;

    if (available) {
      counts.availableProductCount += 1;
    }

    countsByTenant.set(
      product.tenantId,
      counts,
    );
  }

  const allVisibleStores =
    subscriptionVisibleProfiles
      .map((profile) =>
        serializePublicSeller(
          profile,
          profile.tenant,
          countsByTenant.get(
            profile.tenantId,
          ),
        ),
      )
      .filter(
        (store) =>
          store.availableProductCount > 0 && (!openOnly || !store.temporarilyClosed),
      );

  function normalizeAreaName(value) {
    const cleaned = String(value || "")
      .trim()
      .replace(/\s+/g, " ");

    if (!cleaned) return "";

    return cleaned;
  }

  const areaMap = new Map();

  for (const store of allVisibleStores) {
    const normalized =
      normalizeAreaName(
        store.location?.area ||
          store.location?.district,
      );

    if (!normalized) continue;

    const key =
      normalized.toLocaleLowerCase();

    if (!areaMap.has(key)) {
      areaMap.set(
        key,
        normalized,
      );
    }
  }

  const areas = Array.from(
    areaMap.values(),
  ).sort((left, right) =>
    left.localeCompare(right),
  );

  const requestedArea =
    normalizeAreaName(area)
      .toLocaleLowerCase();

  const visible = requestedArea
    ? allVisibleStores.filter(
        (store) =>
          normalizeAreaName(
            store.location?.area ||
              store.location?.district,
          ).toLocaleLowerCase() ===
          requestedArea,
      )
    : [...allVisibleStores];

  if (sort === "products") {
    visible.sort((left, right) => {
      const difference =
        right.availableProductCount -
        left.availableProductCount;

      if (difference !== 0) {
        return difference;
      }

      return String(
        left.name || "",
      ).localeCompare(
        String(right.name || ""),
      );
    });
  }

  const total = visible.length;

  const pages = Math.max(
    1,
    Math.ceil(total / limit),
  );

  const safePage = Math.min(
    page,
    pages,
  );

  const startIndex =
    (safePage - 1) * limit;

  return {
    stores: visible.slice(
      startIndex,
      startIndex + limit,
    ),
    areas,

    // Temporary response alias for older web clients.
    districts: areas,

    pagination: {
      page: safePage,
      limit,
      total,
      pages,
      hasPreviousPage:
        safePage > 1,
      hasNextPage:
        safePage < pages,
    },
    filters: {
      search: search || "",
      area:
        areaMap.get(
          requestedArea,
        ) || "",

      // Temporary filter alias for older clients.
      district:
        areaMap.get(
          requestedArea,
        ) || "",

      fulfilment,
      openOnly,
      sort,
    },
  };
}


// REVIEWS-12C: approved-only, batched, tenant-scoped ratings.
// Do not accept browser-provided identifiers or public review counts.
async function attachApprovedProductRatings(publicRows, dbRows, sellerByTenant) {
  if (process.env.MARKETPLACE_PRODUCT_FEEDBACK_ENABLED !== "true" || !publicRows.length) return publicRows;
  const source = new Map();
  for (const row of dbRows) {
    const seller = sellerByTenant.get(row.tenantId);
    if (!seller?.publicSlug || !row.marketplaceSlug) continue;
    source.set(`${seller.publicSlug}/${row.marketplaceSlug}`, row);
  }
  const eligible = publicRows.map(row => source.get(`${row.seller?.slug}/${row.slug}`));
  const ids = [...new Set(eligible.filter(Boolean).map(row => row.id))];
  if (!ids.length) return publicRows;
  const groups = await prisma.marketplaceProductReview.groupBy({
    by: ["productId", "tenantId"],
    where: { productId: { in: ids }, status: "APPROVED" },
    _avg: { rating: true },
    _count: { _all: true },
  });
  const trusted = new Map(groups.map(row => [`${row.tenantId}/${row.productId}`, row]));
  return publicRows.map((row, index) => {
    const original = eligible[index];
    const aggregate = original && trusted.get(`${original.tenantId}/${original.id}`);
    const count = Number(aggregate?._count?._all || 0);
    const average = Number(aggregate?._avg?.rating);
    return {
      ...row,
      reviewCount: count,
      averageRating: count > 0 && Number.isFinite(average) ? Math.round(average * 10) / 10 : null,
    };
  });
}

async function getPublicStore(publicSlug, query = {}) {
  const seller = await findVisibleSeller(publicSlug);

  if (!seller) return null;

  const search = cleanString(query.search, 100);
  const requestedCategory = cleanString(
    query.category,
    120,
  );

  const category = isMainMarketplaceCategory(requestedCategory)
    ? ""
    : requestedCategory;
  const page = safeInteger(query.page, 1, 1, 100000);
  const limit = safeInteger(
    query.limit,
    DEFAULT_PAGE_SIZE,
    1,
    MAX_PAGE_SIZE,
  );

  const products = await prisma.product.findMany({
    where: publishedProductWhere({
      tenantId: seller.tenantId,
      ...(category
        ? {
            OR: [
              {
                marketplaceCategory: {
                  equals: category,
                  mode: "insensitive",
                },
              },
              {
                category: {
                  equals: category,
                  mode: "insensitive",
                },
              },
            ],
          }
        : {}),
      ...(search
        ? {
            OR: [
              {
                marketplaceTitle: {
                  contains: search,
                  mode: "insensitive",
                },
              },
              {
                marketplaceDescription: {
                  contains: search,
                  mode: "insensitive",
                },
              },
              {
                name: {
                  contains: search,
                  mode: "insensitive",
                },
              },
              {
                category: {
                  contains: search,
                  mode: "insensitive",
                },
              },
              {
                marketplaceCategory: {
                  contains: search,
                  mode: "insensitive",
                },
              },
            ],
          }
        : {}),
    }),
    select: publicProductSelect,
    orderBy: [
      { marketplacePublishedAt: "desc" },
      { name: "asc" },
    ],
  });

  const visibleProducts = products
    .filter((product) =>
      productMatchesMarketplaceCategory(
        product,
        requestedCategory,
      ),
    )
    .map((product) => serializePublicProduct(product, seller))
    .filter(Boolean);

  const categories = Array.from(
    new Set(
      visibleProducts
        .map((product) => product.category)
        .filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  const total = visibleProducts.length;
  const start = (page - 1) * limit;

  return {
    store: serializePublicSeller(seller, seller.tenant, {
      productCount: total,
      availableProductCount: total,
    }),
    products: await attachApprovedProductRatings(
      visibleProducts.slice(start, start + limit), products, new Map([[seller.tenantId, seller]]),
    ),
    categories,
    pagination: {
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function getPublicProduct(storeSlug, productSlug) {
  const seller = await findVisibleSeller(storeSlug);

  if (!seller) return null;

  const slug = cleanString(productSlug, 120);

  if (!slug) return null;

  const product = await prisma.product.findFirst({
    where: publishedProductWhere({
      tenantId: seller.tenantId,
      marketplaceSlug: slug,
    }),
    select: publicProductSelect,
  });

  if (!product) return null;

  const serialized = serializePublicProduct(product, seller);

  if (!serialized) return null;

  return {
    store: serializePublicSeller(seller, seller.tenant, {
      productCount: 1,
      availableProductCount: 1,
    }),
    product: (await attachApprovedProductRatings([serialized], [product], new Map([[seller.tenantId, seller]])))[0],
  };
}

// WEB-01AU: public, non-sensitive Shop facets over the eligible catalogue.
const SHOP_FACET_CATEGORIES = [
  "Electronics", "Hardware / Quincaillerie",
  "Home & kitchen materials", "Lighting", "Spare parts",
];
const SHOP_STOCK_STATUSES = new Set([
  "in_stock", "low_stock", "out_of_stock",
]);

function parseFacetSelection(input, max = 20) {
  return [...new Set(String(input || "").split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry && entry.length <= 100))].slice(0, max);
}

// Namespaced category paths prevent identical subcategory labels across parents
// from selecting unrelated products. Never use client-supplied values as SQL.
function parseShopCategorySelection(input) {
  const allowed = new Map(SHOP_FACET_CATEGORIES.map((name) => [name.toLowerCase(), name]));
  return parseFacetSelection(input, 5).map((value) => allowed.get(value)).filter(Boolean);
}

function parseShopSubcategorySelection(input) {
  return [...new Set(String(input || "").split(",").map((value) => value.trim())
    .filter((value) => value.length <= 160 && value.includes("::")))].slice(0, 40)
    .map((value) => {
      const boundary = value.indexOf("::");
      const parent = SHOP_FACET_CATEGORIES.find((candidate) => candidate.toLowerCase() === value.slice(0, boundary).toLowerCase());
      const child = value.slice(boundary + 2).trim();
      return parent && child && child.length <= 100 ? { parent, child } : null;
    }).filter(Boolean);
}

function matchesShopSubcategory(product, child) {
  const normalized = normalizeCatalogueToken(child);
  const attributes = product.attributes && typeof product.attributes === "object" && !Array.isArray(product.attributes) ? product.attributes : {};
  const values = [product.subcategory, product.leafCategory, product.subcategorySlug,
    product.leafCategorySlug, attributes.subcategory, attributes.subSubcategory,
    attributes.productType, product.title].filter(Boolean).map(normalizeCatalogueToken);
  const row = findCatalogueRow(child);
  const slugs = row ? marketplaceCategoryDescendantSlugs(row.node.slug) : [];
  return values.some((value) => value === normalized || value.includes(normalized)) ||
    [product.subcategorySlug, product.leafCategorySlug].some((slug) => slugs.includes(slug));
}

function matchesPublishedShopCategory(product, parent) {
  const aliases = {
    electronics: "electronics",
    hardware: "hardware", "hardware quincaillerie": "hardware", quincaillerie: "hardware",
    "home and kitchen": "home-and-kitchen", "home kitchen": "home-and-kitchen", "home and kitchen materials": "home-and-kitchen",
    lighting: "lighting", "spare parts": "spare-parts",
  };
  const target = aliases[normalizeMarketplaceCategory(parent)];
  if (!target) return false;
  const slug = product.categorySlug;
  if (slug) return slug === target;
  return aliases[normalizeMarketplaceCategory(product.category)] === target;
}

function matchesShopMultiSelection(product, categories, subcategories) {
  if (!categories.length && !subcategories.length) return true;
  const categoryMatch = (parent) => matchesPublishedShopCategory(product, parent);
  return categories.some(categoryMatch) || subcategories.some(({ parent, child }) =>
    categoryMatch(parent) && matchesShopSubcategory(product, child));
}

function buildShopFacets(eligible) {
  const categories = SHOP_FACET_CATEGORIES.map((value) => ({
    value,
    count: eligible.filter((product) =>
      matchesPublishedShopCategory(product, value),
    ).length,
  }));
  const availability = ["in_stock", "low_stock", "out_of_stock"]
    .map((value) => ({
      value,
      count: eligible.filter((product) => product.stockStatus === value).length,
    }));
  const brandMap = new Map();
  for (const product of eligible) {
    const label = cleanString(product.brand, 100);
    if (!label) continue;
    const value = label.toLowerCase();
    const item = brandMap.get(value);
    if (item) item.count += 1;
    else brandMap.set(value, { value, label, count: 1 });
  }
  const brands = [...brandMap.values()].sort((a, b) =>
    a.label.localeCompare(b.label));
  const currencies = [...new Set(eligible.map((p) => p.currency).filter(Boolean))];
  const numeric = eligible.map((p) => Number(p.price))
    .filter((value) => Number.isFinite(value) && value >= 0);
  return {
    total: eligible.length,
    categories,
    availability,
    brands,
    price: currencies.length === 1 && numeric.length
      ? { currency: currencies[0], min: Math.min(...numeric), max: Math.max(...numeric) }
      : null,
  };
}

const { searchRank } = require("./marketplaceSearchRank.cjs");

async function listPublicProducts(query = {}) {
  const search = cleanString(query.search, 100);
  const requestedCategory = cleanString(
    query.category,
    120,
  );
  const subcategory = cleanString(
    query.subcategory,
    120,
  );
  const leafCategory = cleanString(
    query.leafCategory ||
      query.leaf ||
      query.subSubcategory,
    120,
  );
  const category = isMainMarketplaceCategory(requestedCategory)
    ? ""
    : requestedCategory;
  const storeSlug = cleanString(query.store, 72);
  const shopStore = cleanString(query.shopStore, 72);
  const multiCategories = parseShopCategorySelection(query.categories);
  const multiSubcategories = parseShopSubcategorySelection(query.subcategories);
  const brands = parseFacetSelection(query.brands);
  const availability = parseFacetSelection(query.availability, 3)
    .filter((value) => SHOP_STOCK_STATUSES.has(value));
  const page = safeInteger(query.page, 1, 1, 100000);
  const limit = safeInteger(
    query.limit,
    DEFAULT_PAGE_SIZE,
    1,
    MAX_PAGE_SIZE,
  );

  const minimumPriceValue = cleanString(query.minPrice) ? Number(query.minPrice) : NaN;
  const maximumPriceValue = cleanString(query.maxPrice) ? Number(query.maxPrice) : NaN;

  const minimumPrice =
    Number.isFinite(minimumPriceValue) &&
    minimumPriceValue >= 0
      ? minimumPriceValue
      : null;

  const maximumPrice =
    Number.isFinite(maximumPriceValue) &&
    maximumPriceValue >= 0
      ? maximumPriceValue
      : null;

  const onSaleOnly =
    String(query.onSale || "").toLowerCase() === "true";

  const fulfilment = [
    "pickup",
    "delivery",
  ].includes(
    String(query.fulfilment || "").toLowerCase(),
  )
    ? String(query.fulfilment).toLowerCase()
    : "";

  const sort = [
    "newest",
    "relevance",
    "price_asc",
    "price_desc",
    "name",
  ].includes(
    String(query.sort || "").toLowerCase(),
  )
    ? String(query.sort).toLowerCase()
    : "newest";

  const sellers =
    await prisma.marketplaceSellerProfile.findMany({
      where: {
        marketplaceEnabled: true,
        publicSlug: { not: null },
        ...(storeSlug
          ? { publicSlug: storeSlug }
          : {}),
        tenant: {
          status: "ACTIVE",
        },
      },
      include: publicSellerInclude,
    });

  const subscriptionVisibleSellers =
    sellers.filter((seller) =>
      isPublicMarketplaceSubscriptionVisible(
        seller.tenant?.subscription,
      ),
    );

  if (!subscriptionVisibleSellers.length) {
    return {
      products: [],
      categories: [],
      facets: buildShopFacets([]),
      pagination: {
        page,
        limit,
        total: 0,
        pages: 1,
        hasPreviousPage: false,
        hasNextPage: false,
      },
      filters: {
        search: search || "",
        category: requestedCategory || "",
        subcategory: subcategory || "",
        leafCategory: leafCategory || "",
        minPrice: minimumPrice,
        maxPrice: maximumPrice,
        onSale: onSaleOnly,
        fulfilment,
        brands,
        availability,
        sort,
      },
    };
  }

  await attachMarketplaceLogoUrls(
    subscriptionVisibleSellers,
  );

  const sellerByTenant = new Map(
    subscriptionVisibleSellers.map((seller) => [
      seller.tenantId,
      seller,
    ]),
  );

  const products = await prisma.product.findMany({
    where: publishedProductWhere({
      tenantId: {
        in: subscriptionVisibleSellers.map(
          (seller) => seller.tenantId,
        ),
      },
    }),
    select: publicProductSelect,
    orderBy: [
      { marketplacePublishedAt: "desc" },
      { name: "asc" },
    ],
  });

  const allVisibleProducts = products
    .map((product) => {
      const seller =
        sellerByTenant.get(product.tenantId);

      if (!seller) return null;

      const serialized =
        serializePublicProduct(product, seller);

      if (!serialized) return null;

      return {
        ...serialized,
        marketplacePublishedAt:
          product.marketplacePublishedAt
            ? new Date(
                product.marketplacePublishedAt,
              ).toISOString()
            : null,
      };
    })
    .filter(Boolean);

  const categories = Array.from(
    new Set(
      allVisibleProducts
        .map((product) => product.category)
        .filter(Boolean),
    ),
  ).sort((left, right) =>
    left.localeCompare(right),
  );

  const ranks = new Map(allVisibleProducts.map(product => [product, searchRank(product, search)]));
  const searchEligible = allVisibleProducts.filter(product => ranks.get(product) >= 0);
  const facets = buildShopFacets(searchEligible);
  const storeMap = new Map();
  for (const product of searchEligible) {
    const seller = product.seller;
    if (!seller?.slug || !seller?.name) continue;
    const item = storeMap.get(seller.slug);
    if (item) item.count++;
    else storeMap.set(seller.slug, {value:seller.slug,label:seller.name,count:1});
  }
  facets.stores = [...storeMap.values()].sort((a,b)=>a.label.localeCompare(b.label));

  const requestedCategoryRow =
    findCatalogueRow(requestedCategory);

  const requestedSubcategoryRow =
    findCatalogueRow(subcategory);

  const requestedLeafCategoryRow =
    findCatalogueRow(leafCategory);

  const requestedCategorySlugs =
    requestedCategoryRow
      ? marketplaceCategoryDescendantSlugs(
          requestedCategoryRow.node.slug,
        )
      : [];

  const requestedSubcategorySlugs =
    requestedSubcategoryRow
      ? marketplaceCategoryDescendantSlugs(
          requestedSubcategoryRow.node.slug,
        )
      : [];

  const requestedLeafCategorySlug =
    requestedLeafCategoryRow?.node.slug ||
    null;

  const normalizedSubcategory =
    normalizeCatalogueToken(subcategory);

  const normalizedLeafCategory =
    normalizeCatalogueToken(leafCategory);

  const filteredProducts =
    allVisibleProducts.filter((product) => {
      if (!matchesShopMultiSelection(product, multiCategories, multiSubcategories)) return false;
      if (requestedCategory && SHOP_FACET_CATEGORIES.includes(requestedCategory)) {
        if (!matchesPublishedShopCategory(product, requestedCategory)) return false;
      } else if (requestedCategory) {
        const matchesCatalogueCategory =
          requestedCategorySlugs.length > 0 &&
          [
            product.categorySlug,
            product.subcategorySlug,
            product.leafCategorySlug,
          ]
            .filter(Boolean)
            .some((slug) =>
              requestedCategorySlugs.includes(
                slug,
              ),
            );

        const matchesLegacyCategory =
          productMatchesMarketplaceCategory(
            {
              category: product.category,
              subcategory:
                product.subcategory,
              subcategoryOther:
                product.leafCategory,
              marketplaceCategory:
                product.category,
              marketplaceSubcategory:
                product.subcategory,
              marketplaceLeafCategory:
                product.leafCategory,
              marketplaceAttributes:
                product.attributes,
            },
            requestedCategory,
          );

        if (
          !matchesCatalogueCategory &&
          !matchesLegacyCategory
        ) {
          return false;
        }
      }

      if (category && !requestedCategoryRow) {
        const productCategory =
          normalizeCatalogueToken(
            product.category,
          );

        if (
          productCategory !==
          normalizeCatalogueToken(category)
        ) {
          return false;
        }
      }

      if (normalizedSubcategory) {
        const attributes =
          product.attributes &&
          typeof product.attributes === "object" &&
          !Array.isArray(product.attributes)
            ? product.attributes
            : {};

        const subcategoryValues = [
          product.subcategorySlug,
          product.leafCategorySlug,
          product.subcategory,
          product.leafCategory,
          attributes.subcategorySlug,
          attributes.leafCategorySlug,
          attributes.subcategory,
          attributes.subSubcategory,
          attributes.productType,
          product.category,
          product.title,
        ]
          .filter(Boolean)
          .map(normalizeCatalogueToken);

        const matchesCatalogueSubcategory =
          requestedSubcategorySlugs.length > 0 &&
          [
            product.subcategorySlug,
            product.leafCategorySlug,
          ]
            .filter(Boolean)
            .some((slug) =>
              requestedSubcategorySlugs.includes(
                slug,
              ),
            );

        const matchesTextSubcategory =
          subcategoryValues.some(
            (value) =>
              value === normalizedSubcategory ||
              value.includes(
                normalizedSubcategory,
              ) ||
              normalizedSubcategory.includes(
                value,
              ),
          );

        if (
          !matchesCatalogueSubcategory &&
          !matchesTextSubcategory
        ) {
          return false;
        }
      }

      if (normalizedLeafCategory) {
        const leafValues = [
          product.leafCategorySlug,
          product.leafCategory,
          product.subcategorySlug,
          product.subcategory,
          product.attributes?.leafCategorySlug,
          product.attributes?.leafCategory,
          product.attributes?.subSubcategory,
          product.attributes?.productType,
          product.title,
        ]
          .filter(Boolean)
          .map(normalizeCatalogueToken);

        const matchesCatalogueLeaf =
          requestedLeafCategorySlug &&
          product.leafCategorySlug ===
            requestedLeafCategorySlug;

        const matchesTextLeaf =
          leafValues.some(
            (value) =>
              value === normalizedLeafCategory ||
              value.includes(
                normalizedLeafCategory,
              ) ||
              normalizedLeafCategory.includes(
                value,
              ),
          );

        if (
          !matchesCatalogueLeaf &&
          !matchesTextLeaf
        ) {
          return false;
        }
      }

      if (ranks.get(product) < 0) return false;
      if (shopStore && product.seller?.slug !== shopStore) return false;

      if (
        minimumPrice !== null &&
        Number(product.price || 0) <
          minimumPrice
      ) {
        return false;
      }

      if (
        maximumPrice !== null &&
        Number(product.price || 0) >
          maximumPrice
      ) {
        return false;
      }

      if (brands.length && !brands.includes(
        String(product.brand || "").trim().toLowerCase(),
      )) return false;

      if (availability.length && !availability.includes(product.stockStatus)) {
        return false;
      }

      if (onSaleOnly && !product.onSale) {
        return false;
      }

      if (
        fulfilment === "pickup" &&
        !product.pickupEnabled
      ) {
        return false;
      }

      if (
        fulfilment === "delivery" &&
        !product.deliveryEnabled
      ) {
        return false;
      }

      return true;
    });

  filteredProducts.sort((left, right) => {
    if (sort === "relevance" && search) {
      return ranks.get(left)-ranks.get(right) || String(left.title).localeCompare(String(right.title)) || String(left.seller?.slug).localeCompare(String(right.seller?.slug)) || String(left.slug).localeCompare(String(right.slug));
    }
    if (sort === "price_asc") {
      return (
        Number(left.price || 0) -
          Number(right.price || 0) ||
        String(left.title || "").localeCompare(
          String(right.title || ""),
        )
      );
    }

    if (sort === "price_desc") {
      return (
        Number(right.price || 0) -
          Number(left.price || 0) ||
        String(left.title || "").localeCompare(
          String(right.title || ""),
        )
      );
    }

    if (sort === "name") {
      return String(
        left.title || "",
      ).localeCompare(
        String(right.title || ""),
      );
    }

    const leftDate = left.marketplacePublishedAt
      ? new Date(
          left.marketplacePublishedAt,
        ).getTime()
      : 0;

    const rightDate =
      right.marketplacePublishedAt
        ? new Date(
            right.marketplacePublishedAt,
          ).getTime()
        : 0;

    return (
      rightDate -
        leftDate ||
      String(left.title || "").localeCompare(
        String(right.title || ""),
      )
    );
  });

  const total = filteredProducts.length;
  const approximateOnly = Boolean(search && total && filteredProducts.every(p=>ranks.get(p)>=10));
  const pages = Math.max(
    1,
    Math.ceil(total / limit),
  );
  const safePage = Math.min(page, pages);
  const start = (safePage - 1) * limit;

  const selectedProducts = filteredProducts
    .slice(start, start + limit)
    .map(({ marketplacePublishedAt, ...product }) => product);
  const ratedProducts = await attachApprovedProductRatings(
    selectedProducts, products, sellerByTenant,
  );

  return {
    products: ratedProducts,
    searchInfo: { approximateOnly },
    categories,
    facets,
    pagination: {
      page: safePage,
      limit,
      total,
      pages,
      hasPreviousPage: safePage > 1,
      hasNextPage: safePage < pages,
    },
    filters: {
      search: search || "",
      category: requestedCategory || "",
      subcategory: subcategory || "",
      leafCategory: leafCategory || "",
      minPrice: minimumPrice,
      maxPrice: maximumPrice,
      onSale: onSaleOnly,
      fulfilment,
      brands,
      availability,
      categories: multiCategories,
      subcategories: multiSubcategories,
      sort,
    },
  };
}

function getPublicMarketplaceCatalogue() {
  return {
    categories:
      publicMarketplaceCatalogue(),
  };
}

module.exports = {
  calculateAvailableQuantity,
  chooseApprovedImage,
  activeMarketplacePricing,
  serializePublicProduct,
  serializePublicSeller,
  isPublicMarketplaceSubscriptionVisible,
  listPublicStores,
  getPublicStore,
  getPublicProduct,
  listPublicProducts,
  getPublicMarketplaceCatalogue,
};

module.exports.__private = {
  ...(module.exports.__private || {}),
  activeMarketplacePricing,
  buildShopFacets,
  parseFacetSelection,
  parseShopCategorySelection,
  parseShopSubcategorySelection,
  matchesShopMultiSelection,
};
