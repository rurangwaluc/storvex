const crypto = require("crypto");

const prisma = require("../../config/database");
const mp07Settings = require('../store/marketplaceStoreSettings.service');
const {scheduleAllows:mp07ScheduleAllows} = require('../store/marketplaceStoreSettings.contract');
const {notifyCommittedRequest:mp07Notify} = require('../store/marketplaceStoreSettings.notifications');
const { requireMarket } = require("../../config/markets");
const {
  normalizePhone: normalizeMarketPhone,
} = require("../../lib/phone/marketPhone");
const {
  calculateAvailableQuantity,
  activeMarketplacePricing,
} = require("./marketplace.public.service");
const {
  sendEmailMessage,
} = require("../notifications");

const CONTACT_CHANNELS = new Set([
  "WHATSAPP",
  "EMAIL",
]);

const FULFILMENT_METHODS = new Set([
  "PICKUP",
  "DELIVERY",
]);

const PAYMENT_METHODS = new Set([
  "CASH_ON_DELIVERY",
  "MOMO_ON_DELIVERY",
  "PAY_ON_PICKUP",
  "SELLER_APPROVED_OTHER",
]);

const MAX_REQUEST_ITEMS = 25;

function appError(
  status,
  code,
  message,
  details = null,
) {
  const error = new Error(message);

  error.status = status;
  error.code = code;
  error.details = details;

  return error;
}

function cleanString(value, maxLength = 500) {
  const text = String(value || "").trim();

  return text
    ? text.slice(0, maxLength)
    : null;
}

function normalizeToken(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeEmail(value) {
  const email = cleanString(value, 254);

  return email
    ? email.toLowerCase()
    : null;
}

function marketHasReviewedPhonePolicy(market) {
  return Boolean(
    Number.isInteger(market?.phone?.nationalLength) &&
      market.phone.nationalLength > 0 &&
      Array.isArray(market?.phone?.nationalPrefixes) &&
      market.phone.nationalPrefixes.length > 0,
  );
}

function normalizePhone(value, market) {
  const phone = cleanString(value, 40);

  if (!phone) return null;

  if (!market || !marketHasReviewedPhonePolicy(market)) {
    return phone;
  }

  return normalizeMarketPhone({
    countryCode: market.countryCode,
    input: phone,
  });
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    String(value || ""),
  );
}

function positiveInteger(value) {
  const number = Number(value);

  if (
    !Number.isInteger(number) ||
    number <= 0
  ) {
    return null;
  }

  return number;
}

function normalizeList(value) {
  if (!Array.isArray(value)) return [];

  return value
    .map(normalizeToken)
    .filter(Boolean)
    .filter(
      (item, index, values) =>
        values.indexOf(item) === index,
    );
}

function marketplaceRequestDateKey(
  now = new Date(),
  timezone,
) {
  const timeZone = cleanString(timezone, 100);

  if (!timeZone) {
    throw appError(
      500,
      "MARKETPLACE_TIMEZONE_REQUIRED",
      "The seller timezone is not configured.",
    );
  }

  const parts = new Intl.DateTimeFormat(
    "en-CA",
    {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    },
  ).formatToParts(new Date(now));

  const values = Object.fromEntries(
    parts.map((part) => [
      part.type,
      part.value,
    ]),
  );

  return [
    values.year,
    values.month,
    values.day,
  ].join("");
}

function marketplaceRequestNumber(
  marketplaceCode,
  dateKey,
  sequence,
) {
  const businessCode = String(
    marketplaceCode || "",
  )
    .trim()
    .toUpperCase();

  if (!/^[A-Z]{3}$/.test(businessCode)) {
    throw appError(
      500,
      "REQUEST_BUSINESS_CODE_INVALID",
      "The business request code is invalid.",
    );
  }

  return `SVX-${businessCode}-${dateKey}-${String(
    sequence,
  ).padStart(3, "0")}`;
}

async function nextMarketplaceRequestNumber(
  tenantId,
  marketplaceCode,
  timezone,
  now = new Date(),
  database = prisma,
) {
  const businessId = cleanString(
    tenantId,
    200,
  );

  if (!businessId) {
    throw appError(
      500,
      "REQUEST_BUSINESS_REQUIRED",
      "The business could not be identified for this order.",
    );
  }

  const dateKey =
    marketplaceRequestDateKey(
      now,
      timezone,
    );

  const rows = await database.$queryRaw`
    INSERT INTO "MarketplaceRequestDailySequence"
      (
        "tenantId",
        "dateKey",
        "lastNumber",
        "createdAt",
        "updatedAt"
      )
    VALUES
      (
        ${businessId},
        ${dateKey},
        1,
        NOW(),
        NOW()
      )
    ON CONFLICT ("tenantId", "dateKey")
    DO UPDATE SET
      "lastNumber" =
        "MarketplaceRequestDailySequence"."lastNumber" + 1,
      "updatedAt" = NOW()
    RETURNING "lastNumber"
  `;

  const sequence = Number(
    rows?.[0]?.lastNumber,
  );

  if (
    !Number.isInteger(sequence) ||
    sequence < 1
  ) {
    throw appError(
      500,
      "REQUEST_NUMBER_FAILED",
      "The order number could not be created.",
    );
  }

  return marketplaceRequestNumber(
    marketplaceCode,
    dateKey,
    sequence,
  );
}

function trackingToken() {
  return crypto
    .randomBytes(24)
    .toString("hex");
}

function marketplacePublicBaseUrl() {
  const configured =
    cleanString(
      process.env.MARKETPLACE_PUBLIC_URL,
      500,
    ) ||
    cleanString(
      process.env.PUBLIC_WEB_URL,
      500,
    ) ||
    cleanString(
      process.env.WEB_APP_URL,
      500,
    ) ||
    "https://www.storvex.rw";

  return configured.replace(/\/+$/, "");
}

function marketplaceProductUrl(
  storeSlug,
  productSlug,
) {
  const safeStoreSlug =
    encodeURIComponent(
      cleanString(storeSlug, 72) || "",
    );

  const safeProductSlug =
    encodeURIComponent(
      cleanString(productSlug, 120) || "",
    );

  if (
    !safeStoreSlug ||
    !safeProductSlug
  ) {
    return null;
  }

  return `${marketplacePublicBaseUrl()}/marketplace/${safeStoreSlug}/${safeProductSlug}`;
}

function money(value) {
  return Math.max(
    0,
    Number(value || 0),
  );
}

function formatMoney(value, currency) {
  const amount = money(value);
  const currencyCode = cleanString(
    currency,
    16,
  )?.toUpperCase();

  if (!currencyCode) {
    return new Intl.NumberFormat(
      "en",
      {
        maximumFractionDigits: 2,
      },
    ).format(amount);
  }

  return new Intl.NumberFormat(
    "en",
    {
      style: "currency",
      currency: currencyCode,
      currencyDisplay: "code",
    },
  )
    .format(amount)
    .replace(/\u00a0/g, " ");
}

function validateRequestInput(body = {}, online = false) {
  const storeSlug = cleanString(
    body.storeSlug,
    72,
  );

  const clientRequestId = cleanString(
    body.clientRequestId,
    120,
  );

  const preferredContact = normalizeToken(
    body.preferredContact,
  );

  const fulfilmentMethod = normalizeToken(
    body.fulfilmentMethod,
  );

  const deliveryCoverage = normalizeToken(
    body.deliveryCoverage,
  );

  const paymentMethod = normalizeToken(
    body.paymentMethod,
  );

  const customerName = cleanString(
    body.customerName,
    160,
  );

  const customerPhone = cleanString(
    body.customerPhone,
    40,
  );

  const customerEmail = normalizeEmail(
    body.customerEmail,
  );

  const deliveryAddress = cleanString(
    body.deliveryAddress,
    500,
  );

  const deliveryArea = cleanString(
    body.deliveryArea,
    120,
  );

  const deliveryLocality = cleanString(
    body.deliveryLocality,
    120,
  );

  const deliveryDistrict = cleanString(
    body.deliveryDistrict,
    120,
  );

  const deliverySector = cleanString(
    body.deliverySector,
    120,
  );

  const customerNote = cleanString(
    body.customerNote,
    1000,
  );

  if (!storeSlug) {
    throw appError(
      400,
      "MARKETPLACE_STORE_REQUIRED",
      "Choose the store receiving this order.",
    );
  }

  if (
    !clientRequestId ||
    clientRequestId.length < 8
  ) {
    throw appError(
      400,
      "CLIENT_REQUEST_ID_REQUIRED",
      "A valid request identifier is required.",
    );
  }

  if (
    !CONTACT_CHANNELS.has(
      preferredContact,
    )
  ) {
    throw appError(
      400,
      "INVALID_CONTACT_CHANNEL",
      "Choose WhatsApp or email.",
    );
  }

  if (
    !FULFILMENT_METHODS.has(
      fulfilmentMethod,
    )
  ) {
    throw appError(
      400,
      "INVALID_FULFILMENT_METHOD",
      "Choose store pickup or delivery.",
    );
  }

  if (
    !(online ? paymentMethod === "FLUTTERWAVE_ONLINE" : PAYMENT_METHODS.has(paymentMethod))
  ) {
    throw appError(
      400,
      "INVALID_PAYMENT_METHOD",
      "Choose an available payment method.",
    );
  }

  if (!customerName) {
    throw appError(
      400,
      "CUSTOMER_NAME_REQUIRED",
      "Enter the customer name.",
    );
  }

  if (
    preferredContact === "WHATSAPP" &&
    !customerPhone
  ) {
    throw appError(
      400,
      "CUSTOMER_PHONE_REQUIRED",
      "Enter the WhatsApp phone number.",
    );
  }

  if (
    preferredContact === "EMAIL" &&
    (
      !customerEmail ||
      !validEmail(customerEmail)
    )
  ) {
    throw appError(
      400,
      "CUSTOMER_EMAIL_REQUIRED",
      "Enter a valid email address.",
    );
  }

  const usesGenericDeliveryLocation =
    Boolean(
      deliveryArea ||
      deliveryLocality,
    );

  if (
    fulfilmentMethod === "DELIVERY" &&
    !usesGenericDeliveryLocation &&
    !["KIGALI", "OUTSIDE_KIGALI"].includes(
      deliveryCoverage,
    )
  ) {
    throw appError(
      400,
      "DELIVERY_COVERAGE_REQUIRED",
      "Choose Kigali City or outside Kigali.",
    );
  }

  if (
    fulfilmentMethod === "DELIVERY" &&
    !usesGenericDeliveryLocation &&
    !deliveryDistrict
  ) {
    throw appError(
      400,
      "DELIVERY_DISTRICT_REQUIRED",
      "Enter the delivery district.",
    );
  }

  if (
    fulfilmentMethod === "DELIVERY" &&
    !usesGenericDeliveryLocation &&
    !deliverySector
  ) {
    throw appError(
      400,
      "DELIVERY_SECTOR_REQUIRED",
      "Enter the delivery sector.",
    );
  }

  if (
    fulfilmentMethod === "DELIVERY" &&
    !deliveryAddress
  ) {
    throw appError(
      400,
      "DELIVERY_ADDRESS_REQUIRED",
      "Enter the delivery address.",
    );
  }

  if (
    !Array.isArray(body.items) ||
    body.items.length === 0
  ) {
    throw appError(
      400,
      "REQUEST_ITEMS_REQUIRED",
      "Add at least one product.",
    );
  }

  if (
    body.items.length >
    MAX_REQUEST_ITEMS
  ) {
    throw appError(
      400,
      "TOO_MANY_REQUEST_ITEMS",
      `A request can contain up to ${MAX_REQUEST_ITEMS} products.`,
    );
  }

  const itemMap = new Map();

  for (const rawItem of body.items) {
    const productSlug = cleanString(
      rawItem?.productSlug,
      120,
    );

    const quantity = positiveInteger(
      rawItem?.quantity,
    );

    if (!productSlug) {
      throw appError(
        400,
        "PRODUCT_SLUG_REQUIRED",
        "Every order item must have a valid product reference.",
      );
    }

    if (!quantity) {
      throw appError(
        400,
        "INVALID_REQUEST_QUANTITY",
        "Every requested quantity must be a whole number greater than zero.",
      );
    }

    const existing =
      itemMap.get(productSlug);

    itemMap.set(productSlug, {
      productSlug,
      quantity:
        (existing?.quantity || 0) +
        quantity,
    });
  }

  return {
    storeSlug,
    clientRequestId,
    preferredContact,
    fulfilmentMethod,
    deliveryCoverage:
      fulfilmentMethod === "DELIVERY" &&
      ["KIGALI", "OUTSIDE_KIGALI"].includes(
        deliveryCoverage,
      )
        ? deliveryCoverage
        : null,
    paymentMethod,
    customerName,
    customerPhone,
    customerEmail,
    deliveryAddress,
    deliveryArea,
    deliveryLocality,
    deliveryDistrict,
    deliverySector,
    customerNote,
    items: Array.from(itemMap.values()),
  };
}

function resolveDeliveryLocation(
  input,
  market,
) {
  if (
    input.fulfilmentMethod !== "DELIVERY"
  ) {
    return {
      area: null,
      locality: null,
    };
  }

  const area =
    cleanString(
      input.deliveryArea ||
        input.deliveryDistrict,
      120,
    );

  const locality =
    cleanString(
      input.deliveryLocality ||
        input.deliverySector,
      120,
    );

  if (
    market?.location?.schema ===
      "DISTRICT_SECTOR" &&
    !area
  ) {
    throw appError(
      400,
      "DELIVERY_AREA_REQUIRED",
      "Enter the delivery area.",
    );
  }

  if (!locality) {
    throw appError(
      400,
      "DELIVERY_LOCALITY_REQUIRED",
      "Enter the delivery locality.",
    );
  }

  return {
    area,
    locality,
  };
}

function formatCustomerPhone(value) {
  const phone = cleanString(value, 80);

  if (!phone) return null;

  if (phone.startsWith("+")) {
    return phone;
  }

  if (/^\d+$/.test(phone)) {
    return `+${phone}`;
  }

  return phone;
}

function requestProductWording(items) {
  const itemCount = Array.isArray(items)
    ? items.length
    : 0;

  return {
    isMultiple: itemCount > 1,
    product:
      itemCount > 1
        ? "products"
        : "product",
    thisProduct:
      itemCount > 1
        ? "these products"
        : "this product",
  };
}

function buildSellerRequestNextStep({
  request,
  items,
}) {
  const {
    product,
    thisProduct,
  } = requestProductWording(items);

  if (
    request.fulfilmentMethod === "PICKUP"
  ) {
    return `Please confirm availability and let me know when the ${product} ${
      product === "products"
        ? "are"
        : "is"
    } ready for collection.`;
  }

  if (
    !request.deliveryArea &&
    request.deliveryCoverage ===
      "OUTSIDE_KIGALI"
  ) {
    return `Please confirm availability for ${thisProduct} and the delivery cost before processing the order.`;
  }

  return `Please confirm availability and the delivery arrangements for ${thisProduct}.`;
}

function buildCustomerRequestNextStep({
  request,
  items,
}) {
  const {
    product,
    thisProduct,
  } = requestProductWording(items);

  const businessName =
    request.sellerNameSnapshot ||
    "The store";

  if (
    request.fulfilmentMethod === "PICKUP"
  ) {
    return `${businessName} will confirm when your ${product} ${
      product === "products"
        ? "are"
        : "is"
    } ready for collection.`;
  }

  if (
    !request.deliveryArea &&
    request.deliveryCoverage ===
      "OUTSIDE_KIGALI"
  ) {
    return `${businessName} will confirm availability and the delivery cost for ${thisProduct}.`;
  }

  return `${businessName} will confirm availability and the delivery arrangements for ${thisProduct}.`;
}

function buildWhatsappMessage({
  request,
  items,
}) {
  const lines = [
    `Hello ${request.sellerNameSnapshot},`,
    "",
    "I have submitted a product request through Storvex.",
    "",
    "*Order number*",
    request.requestNumber,
    "",
  ];

  items.forEach((item, index) => {
    if (items.length > 1) {
      lines.push(
        `*Product ${index + 1}*`,
      );
    } else {
      lines.push("*Product*");
    }

    lines.push(
      item.productTitleSnapshot,
      "",
      "*Quantity*",
      String(item.quantity),
      "",
      "*Item total*",
      formatMoney(
        item.lineTotal,
        request.currency,
      ),
      "",
    );

    if (item.productUrlSnapshot) {
      lines.push(
        "*View product*",
        item.productUrlSnapshot,
        "",
      );
    }
  });

  lines.push(
    "*Total*",
    formatMoney(
      request.total,
      request.currency,
    ),
    "",
    "*How I will receive it*",
    request.fulfilmentMethod === "DELIVERY"
      ? `Delivery by ${request.sellerNameSnapshot}`
      : "Store pickup",
    "",
  );

  if (
    request.fulfilmentMethod === "DELIVERY"
  ) {
    const deliveryArea =
      request.deliveryArea ||
      request.deliveryDistrict ||
      (
        request.deliveryCoverage ===
        "OUTSIDE_KIGALI"
          ? "Outside Kigali"
          : request.deliveryCoverage ===
              "KIGALI"
            ? "Kigali City"
            : null
      );

    if (deliveryArea) {
      lines.push(
        "*Delivery area*",
        deliveryArea,
        "",
      );
    }

    if (request.deliveryAddress) {
      lines.push(
        "*Delivery address*",
        request.deliveryAddress,
        "",
      );
    }

    const location = [
      request.deliveryLocality ||
        request.deliverySector,
      request.deliveryArea
        ? null
        : request.deliveryDistrict,
    ]
      .filter(Boolean)
      .join(", ");

    if (location) {
      lines.push(
        "*Location*",
        location,
        "",
      );
    }
  }

  lines.push(
    "*Customer*",
    request.customerName,
    "",
  );

  const customerPhone =
    formatCustomerPhone(
      request.customerPhone,
    );

  if (customerPhone) {
    lines.push(
      "*Phone*",
      customerPhone,
      "",
    );
  }

  if (request.customerNote) {
    lines.push(
      "*Note*",
      request.customerNote,
      "",
    );
  }

  lines.push(
    buildSellerRequestNextStep({
      request,
      items,
    }),
  );

  lines.push(
    "",
    "Thank you.",
  );

  return lines.join("\n");
}

function buildWhatsappUrl(phone, message) {
  const destination = String(phone || "")
    .trim()
    .replace(/[^\d]/g, "");

  if (!destination) return null;

  return `https://wa.me/${destination}?text=${encodeURIComponent(
    message,
  )}`;
}

function buildRequestEmail({
  request,
  items,
  audience,
}) {
  const isSeller = audience === "SELLER";

  const nextStep = isSeller
    ? buildSellerRequestNextStep({
        request,
        items,
      })
    : buildCustomerRequestNextStep({
        request,
        items,
      });

  const heading = isSeller
    ? `New order request ${request.requestNumber}`
    : `Your order request ${request.requestNumber}`;

  const intro = isSeller
    ? `${request.customerName} sent a new order request through Storvex.`
    : `Your request has been sent to ${request.sellerNameSnapshot}. ${request.sellerNameSnapshot} will confirm availability and the next steps.`;

  const itemText = items
    .map(
      (item) =>
        [
          item.productTitleSnapshot,
          `Quantity: ${item.quantity}`,
          `Unit price: ${formatMoney(
            item.unitPrice,
            request.currency,
          )}`,
          `Item total: ${formatMoney(
            item.lineTotal,
            request.currency,
          )}`,
          item.productUrlSnapshot
            ? `Product: ${item.productUrlSnapshot}`
            : null,
        ]
          .filter(Boolean)
          .join("\n"),
    )
    .join("\n\n");

  const text = [
    heading,
    "",
    intro,
    "",
    itemText,
    "",
    `Fulfilment: ${
      request.fulfilmentMethod ===
      "DELIVERY"
        ? `Delivery by ${request.sellerNameSnapshot}`
        : "Store pickup"
    }`,
    `Payment: ${String(
      request.paymentMethod,
    )
      .toLowerCase()
      .replace(/_/g, " ")}`,
    `Total: ${formatMoney(
      request.total,
      request.currency,
    )}`,
    "",
    `Customer: ${request.customerName}`,
    request.customerPhone
      ? `Phone: ${request.customerPhone}`
      : null,
    request.customerEmail
      ? `Email: ${request.customerEmail}`
      : null,
    request.deliveryAddress
      ? `Delivery address: ${request.deliveryAddress}`
      : null,
    request.customerNote
      ? `Note: ${request.customerNote}`
      : null,
    "",
    nextStep,
  ]
    .filter((value) =>
      value !== null &&
      value !== undefined
    )
    .join("\n");

  const rows = items
    .map(
      (item) => `
        <tr>
          <td style="padding:12px 0;border-bottom:1px solid #e5e7eb;">
            <div style="margin-bottom:4px;font-size:12px;color:#64748b;">
              <strong>Product</strong>
            </div>

            <strong>${escapeHtml(
              item.productTitleSnapshot,
            )}</strong>

            <div style="margin-top:6px;color:#64748b;">
              <strong>Quantity:</strong>
              ${item.quantity}
            </div>

            <div style="margin-top:4px;color:#64748b;">
              <strong>Unit price:</strong>
              ${escapeHtml(
                formatMoney(
                  item.unitPrice,
                  request.currency,
                ),
              )}
            </div>

            ${
              item.productUrlSnapshot
                ? `
                  <div style="margin-top:8px;">
                    <a
                      href="${escapeHtml(
                        item.productUrlSnapshot,
                      )}"
                      style="color:#2563eb;text-decoration:none;font-weight:700;"
                    >
                      <strong>View product</strong>
                    </a>
                  </div>
                `
                : ""
            }
          </td>

          <td align="right" style="padding:12px 0;border-bottom:1px solid #e5e7eb;">
            <div style="margin-bottom:4px;font-size:12px;color:#64748b;">
              <strong>Item total</strong>
            </div>

            <strong>
              ${escapeHtml(
                formatMoney(
                  item.lineTotal,
                  request.currency,
                ),
              )}
            </strong>
          </td>
        </tr>
      `,
    )
    .join("");

  const html = `
    <div style="margin:0;padding:24px;background:#f6f8fb;font-family:Arial,sans-serif;color:#0f172a;">
      <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;padding:28px;">
        <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#2563eb;">
          Storvex Marketplace
        </p>

        <h1 style="margin:0;font-size:24px;line-height:1.25;">
          ${escapeHtml(heading)}
        </h1>

        <p style="margin:12px 0 0;line-height:1.5;color:#475569;">
          <strong>Order number:</strong>
          ${escapeHtml(request.requestNumber)}
        </p>

        <p style="margin:16px 0 10px;line-height:1.6;color:#475569;">
          ${escapeHtml(intro)}
        </p>

        <p style="margin:0 0 22px;line-height:1.6;color:#475569;">
          ${escapeHtml(nextStep)}
        </p>

        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${rows}
        </table>

        <div style="margin-top:22px;padding-top:18px;border-top:1px solid #e5e7eb;">
          <p style="margin:0 0 8px;">
            <strong>Total:</strong>
            ${escapeHtml(
              formatMoney(
                request.total,
                request.currency,
              ),
            )}
          </p>

          <p style="margin:0 0 8px;">
            <strong>Fulfilment:</strong>
            ${
              request.fulfilmentMethod ===
              "DELIVERY"
                ? `Delivery by ${escapeHtml(
                    request.sellerNameSnapshot,
                  )}`
                : "Store pickup"
            }
          </p>

          <p style="margin:0;">
            <strong>Customer:</strong>
            ${escapeHtml(
              request.customerName,
            )}
          </p>
        </div>
      </div>
    </div>
  `;

  return {
    subject: heading,
    text,
    html,
  };
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const requestProductSelect = {
  id: true,
  tenantId: true,
  name: true,
  sellPrice: true,
  category: true,
  marketplaceTitle: true,
  marketplaceDescription: true,
  marketplacePrice: true,
  marketplaceSalePrice: true,
  marketplaceSaleStartsAt: true,
  marketplaceSaleEndsAt: true,
  marketplaceCategory: true,
  marketplaceSlug: true,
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
    take: 1,
    select: {
      url: true,
    },
  },
  branchInventory: {
    select: {
      qtyOnHand: true,
      qtyReserved: true,
    },
  },
};

function assertSameSellerRequestRetry(
  existing,
  input,
  seller,
  marketplaceCustomerId = null,
) {
  // Idempotency keys are global; they must never cross a seller boundary.
  if (
    !existing ||
    !seller?.tenantId ||
    existing.tenantId !== seller.tenantId
  ) {
    throw appError(
      409,
      "MARKETPLACE_REQUEST_ID_CONFLICT",
      "This request identifier belongs to a different request. Check your orders before retrying.",
    );
  }

  const existingItems = new Map(
    (existing.items || []).map((item) => [
      item.productSlugSnapshot,
      item.quantity,
    ]),
  );
  const itemsMatch =
    existingItems.size === input.items.length &&
    input.items.every(
      ({ productSlug, quantity }) =>
        existingItems.get(productSlug) === quantity,
    );

  if (
    !itemsMatch ||
    existing.marketplaceCustomerId !== marketplaceCustomerId ||
    existing.customerName !== input.customerName ||
    (existing.customerEmail || null) !== (input.customerEmail || null) ||
    existing.preferredContact !== input.preferredContact ||
    existing.fulfilmentMethod !== input.fulfilmentMethod ||
    existing.paymentMethod !== input.paymentMethod ||
    (existing.deliveryAddress || null) !== (input.deliveryAddress || null)
  ) {
    throw appError(
      409,
      "MARKETPLACE_REQUEST_ID_CONFLICT",
      "This request identifier was already used with different order details. Check your orders before retrying.",
    );
  }
}

function serializeCreatedRequest(
  request,
  communication = {},
  sellerSlug = null,
) {
  return {
    id: request.id,
    requestNumber:
      request.requestNumber,
    trackingToken:
      request.trackingToken,
    status: request.status,
    preferredContact:
      request.preferredContact,
    fulfilmentMethod:
      request.fulfilmentMethod,
    deliveryCoverage:
      request.deliveryCoverage,
    paymentMethod:
      request.paymentMethod,
    currency: request.currency,
    subtotal: request.subtotal,
    deliveryFee:
      request.deliveryFee,
    total: request.total,
    seller: {
      slug: sellerSlug,
      name:
        request.sellerNameSnapshot,
    },
    items: request.items,
    submittedAt:
      request.submittedAt,
    communication,
  };
}

async function notifyMarketplaceOwner(
  request,
) {
  try {
    await prisma.notification.create({
      data: {
        tenantId: request.tenantId,
        type: "ACTION_REQUIRED",
        title: `New order request ${request.requestNumber}`,
        message: `${request.customerName} requested ${request.items.length} ${
          request.items.length === 1
            ? "product"
            : "products"
        } worth ${formatMoney(
          request.total,
          request.currency,
        )}.`,
        recipientRole: "OWNER",
      },
    });

    return true;
  } catch (error) {
    console.error(
      "Marketplace owner notification failed:",
      error,
    );

    return false;
  }
}

async function sendMarketplaceRequestEmails(
  request,
) {
  const results = {
    seller: null,
    customer: null,
  };

  if (request.sellerEmailSnapshot) {
    const sellerEmail = buildRequestEmail({
      request,
      items: request.items,
      audience: "SELLER",
    });

    results.seller =
      await sendEmailMessage({
        to: request.sellerEmailSnapshot,
        subject: sellerEmail.subject,
        text: sellerEmail.text,
        html: sellerEmail.html,
        entityRef: `marketplace-request-${request.id}-seller`,
      });
  }

  if (request.customerEmail) {
    const customerEmail =
      buildRequestEmail({
        request,
        items: request.items,
        audience: "CUSTOMER",
      });

    results.customer =
      await sendEmailMessage({
        to: request.customerEmail,
        subject: customerEmail.subject,
        text: customerEmail.text,
        html: customerEmail.html,
        entityRef: `marketplace-request-${request.id}-customer`,
      });
  }

  return results;
}


// Shared read-only calculation. Both review and submission use the same
// tenant-scoped product lookup, stock checks and authoritative prices.
async function resolveMarketplaceRequestTerms(input, seller, database = prisma, online = false) {
  const sellerMarket = requireMarket(
    seller.tenant.countryCode,
  );

  const sellerCurrency = cleanString(
    seller.tenant.currencyCode,
    16,
  );

  const sellerTimezone = cleanString(
    seller.tenant.timezone,
    100,
  );

  if (!sellerCurrency) {
    throw appError(
      500,
      "MARKETPLACE_CURRENCY_REQUIRED",
      "The seller currency is not configured.",
    );
  }

  if (!sellerTimezone) {
    throw appError(
      500,
      "MARKETPLACE_TIMEZONE_REQUIRED",
      "The seller timezone is not configured.",
    );
  }

  const normalizedCustomerPhone =
    input.customerPhone
      ? normalizePhone(
          input.customerPhone,
          sellerMarket,
        )
      : null;

  if (
    input.preferredContact === "WHATSAPP" &&
    !normalizedCustomerPhone
  ) {
    throw appError(
      400,
      "CUSTOMER_PHONE_INVALID",
      `Enter a valid WhatsApp phone number for ${sellerMarket.countryName}.`,
    );
  }

  const {
    area: deliveryArea,
    locality: deliveryLocality,
  } = resolveDeliveryLocation(
    input,
    sellerMarket,
  );

  const mp07 = await mp07Settings.read(seller.tenantId,database);
  if (seller.temporarilyClosed || !mp07ScheduleAllows(mp07.configuration,sellerTimezone)) {
    throw appError(
      409,
      "MARKETPLACE_STORE_CLOSED",
      "This store is temporarily closed.",
    );
  }

  if (
    input.fulfilmentMethod === "PICKUP" &&
    !seller.pickupEnabled
  ) {
    throw appError(
      409,
      "PICKUP_NOT_AVAILABLE",
      "Store pickup is not available from this seller.",
    );
  }

  if (
    input.fulfilmentMethod === "DELIVERY" &&
    !seller.deliveryEnabled
  ) {
    throw appError(
      409,
      "DELIVERY_NOT_AVAILABLE",
      "Delivery is not available from this seller.",
    );
  }

  if (
    !online && input.preferredContact === "WHATSAPP" &&
    !normalizePhone(
      seller.whatsappPhone,
      sellerMarket,
    )
  ) {
    throw appError(
      409,
      "SELLER_WHATSAPP_NOT_AVAILABLE",
      "This seller is not currently accepting WhatsApp requests.",
    );
  }

  if (!online && input.preferredContact === "EMAIL") {
    throw appError(
      409,
      "SELLER_EMAIL_NOT_AVAILABLE",
      "This seller is not currently accepting email requests.",
    );
  }

  const allowedPayments = normalizeList(
    seller.paymentMethods,
  );

  if (
    !online && input.paymentMethod !== "SELLER_APPROVED_OTHER" &&
    allowedPayments.length &&
    !allowedPayments.includes(
      input.paymentMethod,
    )
  ) {
    throw appError(
      409,
      "PAYMENT_METHOD_NOT_AVAILABLE",
      "This payment method is not available from the seller.",
    );
  }

  const productSlugs = input.items.map(
    (item) => item.productSlug,
  );

  const products =
    await database.product.findMany({
      where: {
        tenantId: seller.tenantId,
        isActive: true,
        marketplaceStatus: "PUBLISHED",
        marketplaceSlug: {
          in: productSlugs,
        },
        images: {
          some: {
            isMarketplaceApproved: true,
            imageType: "CLEANED",
          },
        },
      },
      select: requestProductSelect,
    });

  const productsBySlug = new Map(
    products.map((product) => [
      product.marketplaceSlug,
      product,
    ]),
  );

  const requestItems = [];
  let subtotal = 0;

  for (const requestedItem of input.items) {
    const product = productsBySlug.get(
      requestedItem.productSlug,
    );

    if (!product) {
      throw appError(
        409,
        "MARKETPLACE_PRODUCT_UNAVAILABLE",
        "One or more products are no longer available.",
        {
          productSlug:
            requestedItem.productSlug,
        },
      );
    }

    const availableQuantity =
      calculateAvailableQuantity(
        product.branchInventory,
      );

    if (
      requestedItem.quantity >
      availableQuantity
    ) {
      throw appError(
        409,
        "MARKETPLACE_STOCK_CHANGED",
        `${
          product.marketplaceTitle ||
          product.name
        } no longer has the requested quantity available.`,
        {
          productSlug:
            requestedItem.productSlug,
          availability:
            availableQuantity > 0
              ? "in_stock"
              : "out_of_stock",
        },
      );
    }

    const pricing =
      activeMarketplacePricing(product);

    const unitPrice = money(
      pricing.price,
    );

    const lineTotal =
      unitPrice *
      requestedItem.quantity;

    subtotal += lineTotal;

    requestItems.push({
      productId: product.id,
      productSlugSnapshot:
        product.marketplaceSlug,
      productTitleSnapshot:
        product.marketplaceTitle ||
        product.name,
      productCategorySnapshot:
        product.marketplaceCategory ||
        product.category ||
        null,
      productImageSnapshot:
        product.images?.[0]?.url ||
        null,
      productUrlSnapshot:
        marketplaceProductUrl(
          seller.publicSlug,
          product.marketplaceSlug,
        ),
      quantity:
        requestedItem.quantity,
      unitPrice,
      lineTotal,
    });
  }

  const deliveryFee =
    input.fulfilmentMethod === "DELIVERY"
      ? money(seller.defaultDeliveryFee)
      : 0;

  const total =
    subtotal + deliveryFee;


  return {
    sellerMarket,
    sellerCurrency,
    sellerTimezone,
    normalizedCustomerPhone,
    deliveryArea,
    deliveryLocality,
    requestItems,
    subtotal,
    deliveryFee,
    total,
  };
}

function marketplaceReviewFingerprint(seller, input, terms) {
  const canonical = JSON.stringify({
    version: 1,
    tenantId: seller.tenantId,
    sellerSlug: seller.publicSlug,
    currency: terms.sellerCurrency,
    fulfilmentMethod: input.fulfilmentMethod,
    paymentMethod: input.paymentMethod,
    // Bind the fulfillment location to review even for equal flat-rate fees.
    deliveryAddress: input.deliveryAddress,
    deliveryArea: input.deliveryArea,
    deliveryLocality: input.deliveryLocality,
    deliveryCoverage: input.deliveryCoverage,
    subtotal: terms.subtotal,
    deliveryFee: terms.deliveryFee,
    total: terms.total,
    items: terms.requestItems.map(item => ({
      productId: item.productId,
      productSlug: item.productSlugSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })).sort((a, b) => a.productSlug.localeCompare(b.productSlug)),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

async function previewMarketplaceRequest(rawBody = {}) {
  const input = validateRequestInput(rawBody);
  const seller = await prisma.marketplaceSellerProfile.findFirst({
    where: {
      publicSlug: input.storeSlug,
      marketplaceEnabled: true,
      tenant: { status: "ACTIVE" },
    },
    include: {
      tenant: {
        select: {
          id: true, name: true, countryCode: true,
          currencyCode: true, timezone: true, status: true,
        },
      },
    },
  });
  if (!seller) {
    throw appError(404, "MARKETPLACE_STORE_NOT_FOUND", "This Marketplace store is not available.");
  }
  const terms = await resolveMarketplaceRequestTerms(input, seller);
  return {
    seller: {
      slug: seller.publicSlug,
      name: seller.displayName || seller.tenant.name,
    },
    currency: terms.sellerCurrency,
    fulfilmentMethod: input.fulfilmentMethod,
    paymentMethod: input.paymentMethod,
    // Request-only: no payment processing, authorization or collection.
    paymentNotice: "No payment is collected. The seller will confirm payment arrangements.",
    deliveryNotice: input.fulfilmentMethod === "DELIVERY"
      ? "Delivery charges are calculated from the seller's current standard fee. Contact the seller about coverage and timing."
      : "The seller will confirm pickup timing and location.",
    cancellationNotice: "Cancellation is subject to the seller's confirmation and applicable terms. Contact the seller before fulfillment.",
    subtotal: terms.subtotal,
    deliveryFee: terms.deliveryFee,
    total: terms.total,
    items: terms.requestItems.map(item => ({
      productSlug: item.productSlugSnapshot,
      title: item.productTitleSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    fingerprint: marketplaceReviewFingerprint(seller, input, terms),
    verifiedAt: new Date().toISOString(),
  };
}

async function submitMarketplaceRequest(
  rawBody = {},
  context = {},
) {
  const marketplaceCustomerId =
    cleanString(
      context.marketplaceCustomerId,
      100,
    ) || null;

  const input =
    validateRequestInput(rawBody);

  const seller =
    await prisma.marketplaceSellerProfile.findFirst({
      where: {
        publicSlug: input.storeSlug,
        marketplaceEnabled: true,
        tenant: {
          status: "ACTIVE",
        },
      },
      include: {
        tenant: {
          select: {
            id: true,
            name: true,
            countryCode: true,
            currencyCode: true,
            timezone: true,
            status: true,
          },
        },
      },
    });

  if (!seller) {
    throw appError(
      404,
      "MARKETPLACE_STORE_NOT_FOUND",
      "This Marketplace store is not available.",
    );
  }

  const existing =
    await prisma.marketplaceRequest.findUnique({
      where: {
        clientRequestId:
          input.clientRequestId,
      },
      include: {
        items: {
          orderBy: {
            createdAt: "asc",
          },
        },
      },
    });

  if (existing) {
    assertSameSellerRequestRetry(
      existing,
      input,
      seller,
      marketplaceCustomerId,
    );
    return {
      created: false,
      request: serializeCreatedRequest(
        existing,
        {
          idempotent: true,
        },
        seller.publicSlug,
      ),
    };
  }

  const {
    sellerMarket,
    sellerCurrency,
    sellerTimezone,
    normalizedCustomerPhone,
    deliveryArea,
    deliveryLocality,
    requestItems,
    subtotal,
    deliveryFee,
    total,
  } = await resolveMarketplaceRequestTerms(input, seller);

  // Reject changed stock/price/delivery/currency after the buyer reviewed.
  // Older request clients without a fingerprint retain their existing contract.
  if (rawBody.reviewFingerprint !== undefined) {
    const expected = marketplaceReviewFingerprint(seller, input, {
      sellerCurrency, subtotal, deliveryFee, total, requestItems,
    });
    const provided = String(rawBody.reviewFingerprint || "");
    if (!/^[a-f0-9]{64}$/.test(provided) || provided !== expected) {
      throw appError(409, "MARKETPLACE_REVIEW_CHANGED",
        "Prices, stock or order terms changed. Review the updated request before submitting.");
    }
  }

  let created;

  try {
    created =
      await prisma.marketplaceRequest.create({
        data: {
          tenantId: seller.tenantId,
          marketplaceCustomerId,
          requestNumber:
            await nextMarketplaceRequestNumber(
              seller.tenantId,
              seller.marketplaceCode,
              sellerTimezone,
            ),
          trackingToken:
            trackingToken(),
          clientRequestId:
            input.clientRequestId,
          preferredContact:
            input.preferredContact,
          fulfilmentMethod:
            input.fulfilmentMethod,
          deliveryCoverage:
            input.deliveryCoverage,
          paymentMethod:
            input.paymentMethod,
          customerName:
            input.customerName,
          customerPhone:
            normalizedCustomerPhone,
          customerEmail:
            input.customerEmail,
          customerCountryCode:
            sellerMarket.countryCode,
          sellerCountryCode:
            sellerMarket.countryCode,
          sellerTimezone,
          deliveryAddress:
            input.deliveryAddress,
          deliveryArea,
          deliveryLocality,
          deliveryDistrict:
            input.deliveryDistrict ||
            deliveryArea,
          deliverySector:
            input.deliverySector ||
            deliveryLocality,
          customerNote:
            input.customerNote,
          currency:
            sellerCurrency,
          subtotal,
          deliveryFee,
          total,
          sellerNameSnapshot:
            seller.displayName ||
            seller.tenant.name,
          sellerPhoneSnapshot:
            normalizePhone(
              seller.customerPhone ||
                seller.whatsappPhone,
              sellerMarket,
            ),
          sellerEmailSnapshot: null,
          items: {
            create: requestItems,
          },
        },
        include: {
          items: {
            orderBy: {
              createdAt: "asc",
            },
          },
        },
      });
  } catch (error) {
    if (error?.code === "P2002") {
      const duplicate =
        await prisma.marketplaceRequest.findUnique({
          where: {
            clientRequestId:
              input.clientRequestId,
          },
          include: {
            items: {
              orderBy: {
                createdAt: "asc",
              },
            },
          },
        });

      if (duplicate) {
        assertSameSellerRequestRetry(
          duplicate,
          input,
          seller,
          marketplaceCustomerId,
        );
        return {
          created: false,
          request:
            serializeCreatedRequest(
              duplicate,
              {
                idempotent: true,
              },
              seller.publicSlug,
            ),
        };
      }
    }

    throw error;
  }

  const ownerNotificationSent =
    await notifyMarketplaceOwner(created);
  // Optional messages are sent only after the existing order transaction has committed.
  await mp07Notify(created.tenantId,created.id,'REQUESTED',{newOrder:true});

  const communication = {
    ownerNotificationSent,
    whatsappUrl: null,
    email: null,
  };

  if (
    input.preferredContact === "WHATSAPP"
  ) {
    communication.whatsappUrl =
      buildWhatsappUrl(
        created.sellerPhoneSnapshot,
        buildWhatsappMessage({
          request: created,
          items: created.items,
        }),
      );
  }

  if (
    input.preferredContact === "EMAIL"
  ) {
    communication.email =
      await sendMarketplaceRequestEmails(
        created,
      );
  }

  return {
    created: true,
    request: serializeCreatedRequest(
      created,
      communication,
      seller.publicSlug,
    ),
  };
}

// Isolated TEST-only buyer preparation. No provider or financial authority.
async function prepareOnlinePickup(raw, context, reviewOnly, rollbackOnly = false) {
  const boundary = require("./marketplaceM6PurchaseBoundary");
  boundary.assertEnabled(process.env);
  const { Prisma } = require("@prisma/client");
  const stock = require("../store/marketplaceStockReservation.service");
  const helpers = require("../store/marketplaceRequests.controller").__private;
  const { eligible } = require("./marketplaceM6OnlineOrderEligibility");
  const buyerId = context?.customer?.id;
  const sessionId = context?.session?.id;
  if (!buyerId || !sessionId) boundary.deny("M6_PURCHASE_SESSION_REQUIRED",401);
  if (raw.fulfilmentMethod !== "PICKUP") boundary.deny("M6_PURCHASE_PICKUP_ONLY");
  if (!/^[a-zA-Z0-9-]{16,80}$/.test(raw.clientRequestId || "")) boundary.deny("M6_PURCHASE_KEY_INVALID",400);
  if (rollbackOnly && reviewOnly) boundary.deny("M6_PURCHASE_MODE_INVALID",400);
  const execute = finish => prisma.$transaction(async tx => {
    const db = await tx.$queryRaw`SELECT current_database() AS name`;
    if(db[0]?.name !== boundary.DB) boundary.deny("M6_PURCHASE_DATABASE_DENIED",403);
    const buyer = await tx.marketplaceCustomer.findUnique({where:{id:buyerId}});
    const session = await tx.marketplaceCustomerSession.findFirst({where:{id:sessionId,customerId:buyerId,isRevoked:false,expiresAt:{gt:new Date()}}});
    if(!buyer || buyer.status!=="ACTIVE" || !session || !buyer.emailVerifiedAt) boundary.deny("M6_PURCHASE_SESSION_REQUIRED",401);
    const input = validateRequestInput({storeSlug:raw.storeSlug,clientRequestId:raw.clientRequestId,items:raw.items,fulfilmentMethod:"PICKUP",paymentMethod:"FLUTTERWAVE_ONLINE",preferredContact:"EMAIL",customerName:buyer.name,customerEmail:buyer.email,customerPhone:buyer.phone},true);
    const seller = await tx.marketplaceSellerProfile.findFirst({where:{publicSlug:input.storeSlug,marketplaceEnabled:true,tenant:{status:"ACTIVE"}},include:{tenant:{select:{id:true,name:true,countryCode:true,currencyCode:true,timezone:true,status:true}}}});
    if(!seller) boundary.deny("M6_PURCHASE_SELLER_UNAVAILABLE");
    // A main pickup location is explicitly presented in the review; no silent branch fallback.
    const branches = await tx.branch.findMany({where:{tenantId:seller.tenantId,status:"ACTIVE",isMain:true},select:{id:true,name:true,address:true},take:2});
    if(branches.length!==1) boundary.deny("M6_PURCHASE_PICKUP_LOCATION_UNAVAILABLE");
    const branch=branches[0];
    const key="m6-pickup-"+crypto.createHash("sha256").update(JSON.stringify([buyerId,seller.tenantId,input.clientRequestId])).digest("hex");
    const existing=await tx.marketplaceRequest.findUnique({where:{clientRequestId:key},include:{items:{include:{product:{select:{tenantId:true}}}}}});
    const fingerprintFor=(terms)=>crypto.createHash("sha256").update(JSON.stringify([buyerId,branch.id,marketplaceReviewFingerprint(seller,input,terms)])).digest("hex");
    async function checked(order){
      const reservations=await tx.marketplaceRequestReservation.findMany({where:{tenantId:seller.tenantId,requestId:order.id}});
      const accepted=eligible({buyerId,order:{...order,items:order.items.map(i=>({...i,productTenantId:i.product?.tenantId})),reservations}});
      return {orderId:accepted.orderId,currency:accepted.currency,total:order.total,providerCheckoutAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false};
    }
    if(existing){
      if(rollbackOnly) boundary.deny("M6_PURCHASE_EXISTING_ORDER");
      assertSameSellerRequestRetry(existing,input,seller,buyerId);
      if(reviewOnly || existing.fulfilmentBranchId!==branch.id || raw.reviewFingerprint!==fingerprintFor({sellerCurrency:existing.currency,subtotal:existing.subtotal,deliveryFee:existing.deliveryFee,total:existing.total,requestItems:existing.items})) boundary.deny("M6_PURCHASE_RETRY_CONFLICT");
      return checked(existing);
    }
    const terms=await resolveMarketplaceRequestTerms(input,seller,tx,true);
    boundary.assertExactTerms(terms);
    const fingerprint=fingerprintFor(terms);
    if(reviewOnly)return {currency:terms.sellerCurrency,subtotal:terms.subtotal,deliveryFee:0,total:terms.total,branch,items:terms.requestItems.map(i=>({productSlug:i.productSlugSnapshot,quantity:i.quantity,unitPrice:i.unitPrice,lineTotal:i.lineTotal})),reviewFingerprint:fingerprint,providerCheckoutAuthorized:false};
    if(raw.reviewFingerprint!==fingerprint)boundary.deny("MARKETPLACE_REVIEW_CHANGED");
    // One outstanding online preparation per buyer in this isolated pilot.
    const pending=await tx.marketplaceRequest.findFirst({where:{marketplaceCustomerId:buyerId,paymentMethod:"FLUTTERWAVE_ONLINE",status:"CONFIRMED"},select:{id:true}});
    if(pending)boundary.deny("M6_PURCHASE_EXISTING_ORDER");
    const created=await tx.marketplaceRequest.create({data:{tenantId:seller.tenantId,marketplaceCustomerId:buyerId,requestNumber:await nextMarketplaceRequestNumber(seller.tenantId,seller.marketplaceCode,terms.sellerTimezone,new Date(),tx),trackingToken:trackingToken(),clientRequestId:key,status:"CONFIRMED",confirmedAt:new Date(),fulfilmentBranchId:branch.id,preferredContact:"EMAIL",fulfilmentMethod:"PICKUP",paymentMethod:"FLUTTERWAVE_ONLINE",customerName:input.customerName,customerEmail:input.customerEmail,customerPhone:terms.normalizedCustomerPhone,customerCountryCode:buyer.countryCode,sellerCountryCode:"RW",sellerTimezone:terms.sellerTimezone,currency:"RWF",subtotal:terms.subtotal,deliveryFee:0,total:terms.total,sellerNameSnapshot:seller.displayName||seller.tenant.name,items:{create:terms.requestItems}},include:{items:{include:{product:{select:{tenantId:true}}}}}});
    const inventoryWhere={tenantId:seller.tenantId,branchId:branch.id,productId:{in:created.items.map(i=>i.productId)}};
    const snapshotArgs={where:inventoryWhere,select:{id:true,qtyOnHand:true,qtyReserved:true},orderBy:{id:"asc"}};
    const before=rollbackOnly?await tx.branchInventory.findMany(snapshotArgs):null;
    const allocations=await stock.reserveMarketplaceStockInTransaction({tx,tenantId:seller.tenantId,requestId:created.id,current:created,fulfilmentBranch:branch,lockProductInventory:helpers.lockProductInventory,buildInventoryAllocations:helpers.buildInventoryAllocations,createBusinessError:helpers.createBusinessError,Prisma});
    const result=await checked(created);
    if(rollbackOnly){
      const after=await tx.branchInventory.findMany(snapshotArgs);
      boundary.assertInventoryDelta(before,after,allocations);
      // Exercise the existing release operation before the rollback sentinel.
      const {provePreProviderRelease}=require("./marketplaceM6PreProviderRelease");
      const releaseVerified=await provePreProviderRelease({tx,order:created,buyerId,tenantId:seller.tenantId,before,snapshotArgs,release:helpers.releaseMarketplaceReservations,deny:boundary.deny});
      return finish({result,before,snapshotArgs,releaseVerified});
    }
    return result;
  },{isolationLevel:"Serializable",maxWait:3000,timeout:10000});
  if(!rollbackOnly) return execute();
  return boundary.runRollbackAcceptance(execute,async proof=>{
    const [db,order,reservations,inventory]=await prisma.$transaction([
      prisma.$queryRaw`SELECT current_database() AS name`,
      prisma.marketplaceRequest.count({where:{id:proof.result.orderId}}),
      prisma.marketplaceRequestReservation.count({where:{requestId:proof.result.orderId}}),
      prisma.branchInventory.findMany(proof.snapshotArgs)
    ],{isolationLevel:"RepeatableRead"});
    if(proof.releaseVerified!==true||db[0]?.name!==boundary.DB||order!==0||reservations!==0||JSON.stringify(inventory)!==JSON.stringify(proof.before)) boundary.deny("M6_ROLLBACK_NOT_VERIFIED",500);
    return {mode:"ROLLBACK_ONLY",rollbackVerified:true,preProviderReleaseVerified:true,orderAbsent:true,reservationsAbsent:true,inventoryRestored:true,currency:proof.result.currency,total:proof.result.total,providerCheckoutAuthorized:false,payoutAuthorized:false,financialReleaseAuthorized:false};
  });
}
module.exports = {
  prepareOnlinePickup,
  submitMarketplaceRequest,
  previewMarketplaceRequest,
};

module.exports.__private = {
  appError,
  cleanString,
  normalizeToken,
  normalizeEmail,
  normalizePhone,
  normalizeList,
  validateRequestInput,
  marketplaceReviewFingerprint,
  resolveMarketplaceRequestTerms,
  assertSameSellerRequestRetry,
  serializeCreatedRequest,
  resolveDeliveryLocation,
  marketplaceRequestDateKey,
  marketplaceRequestNumber,
  nextMarketplaceRequestNumber,
  marketplacePublicBaseUrl,
  marketplaceProductUrl,
  buildWhatsappMessage,
  buildWhatsappUrl,
  buildRequestEmail,
  buildSellerRequestNextStep,
  buildCustomerRequestNextStep,
  requestProductWording,
  formatMoney,
};
