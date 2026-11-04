const test = require("node:test");
const assert = require("node:assert/strict");
const { __private: f } = require("../src/modules/marketplace/marketplace.public.service");
const products = [
  { title: "Laptop", category: "Electronics", subcategory: "Laptops" },
  { title: "Phone", category: "Electronics", subcategory: "Phones" },
  { title: "Drill", category: "Hardware", subcategory: "Tools" },
  { title: "Bulb", category: "Lighting", subcategory: "Bulbs" },
];
const matches = (cats, subs) => products.filter(p => f.matchesShopMultiSelection(p, cats, subs)).map(p=>p.title);
test("multiple parent categories use OR", () => {
  assert.deepEqual(matches(["Electronics", "Lighting"], []), ["Laptop", "Phone", "Bulb"]);
});
test("multiple subcategories remain scoped to parents", () => {
  const subs = f.parseShopSubcategorySelection("Electronics::Phones,Hardware / Quincaillerie::Tools");
  assert.deepEqual(matches([], subs), ["Phone", "Drill"]);
});
test("parent categories OR with independent subcategories", () => {
  const subs = f.parseShopSubcategorySelection("Electronics::Phones");
  assert.deepEqual(matches(["Lighting"], subs), ["Phone", "Bulb"]);
});
test("empty selections include all, invalid category input is ignored", () => {
  assert.equal(matches([], []).length, 4);
  assert.deepEqual(f.parseShopCategorySelection("Electronics,unknown,Lighting"), ["Electronics", "Lighting"]);
});
test("untrusted facet input is bounded", () => {
  assert.equal(f.parseShopSubcategorySelection(Array(80).fill("Electronics::Phones").join(",")).length, 1);
  assert.deepEqual(f.parseShopSubcategorySelection("bad::Phones"), []);
});
