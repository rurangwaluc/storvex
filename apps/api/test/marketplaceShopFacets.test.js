const test = require("node:test");
const assert = require("node:assert/strict");
const { serializePublicProduct, __private } = require("../src/modules/marketplace/marketplace.public.service");

const seller = {
  publicSlug: "example", displayName: "Store", temporarilyClosed: false,
  pickupEnabled: true, deliveryEnabled: true,
  tenant: { name: "Store", currencyCode: "RWF" },
};
const image = [{ url: "approved.webp", imageType: "CLEANED", isMarketplaceApproved: true, isPrimary: true }];
function makeProduct({ brand, qty, reserved = 0, threshold = 0 } = {}) {
  return serializePublicProduct({
    name: "Device", sellPrice: 20000, marketplaceSlug: "device",
    marketplaceCategory: "Phones", brand, minStockLevel: threshold,
    marketplaceAttributes: {}, images: image,
    branchInventory: [{ qtyOnHand: qty, qtyReserved: reserved }],
  }, seller);
}

test("public stock status respects reservations and configured threshold without leaking quantities", () => {
  const low = makeProduct({ brand: "Example", qty: 5, reserved: 3, threshold: 2 });
  assert.equal(low.availability, "in_stock");
  assert.equal(low.stockStatus, "low_stock");
  assert.equal(low.brand, "Example");
  assert.equal(low.availableQuantity, undefined);
  assert.equal(low.minStockLevel, undefined);
  assert.equal(makeProduct({ qty: 2, reserved: 2 }).stockStatus, "out_of_stock");
  assert.equal(makeProduct({ qty: 7, threshold: 2 }).stockStatus, "in_stock");
});

test("public facets count eligible products before paging", () => {
  const items = [
    { ...makeProduct({ brand: "HP", qty: 4, threshold: 5 }), category: "Phones" },
    { ...makeProduct({ brand: "hp", qty: 0 }), category: "Phones" },
    { ...makeProduct({ brand: "Other", qty: 6 }), category: "Phones" },
  ];
  const facets = __private.buildShopFacets(items);
  assert.equal(facets.total, 3);
  assert.deepEqual(facets.availability.map((x) => x.count), [1, 1, 1]);
  assert.equal(facets.brands.find((x) => x.value === "hp").count, 2);
  assert.equal(facets.price.currency, "RWF");
  assert.equal(facets.price.min, 20000);
});

test("facet selections are bounded, unique, and normalized", () => {
  assert.deepEqual(__private.parseFacetSelection(" HP, hp, SONY, ,Sony "), ["hp", "sony"]);
  assert.equal(__private.parseFacetSelection(Array(30).fill("a").join(",")).length, 1);
});

test("mixed currencies omit a misleading single-currency price slider", () => {
  const a = makeProduct({ qty: 1 });
  assert.equal(__private.buildShopFacets([a, { ...a, currency: "UGX" }]).price, null);
});
