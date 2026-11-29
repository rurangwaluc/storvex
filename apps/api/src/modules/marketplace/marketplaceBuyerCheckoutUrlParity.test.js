"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const adapter = fs.readFileSync(
  path.join(__dirname, "marketplaceFlutterwaveSandboxAdapter.js"),
  "utf8"
);
const checkout = fs.readFileSync(
  path.join(__dirname, "marketplaceBuyerProviderPersistentCheckout.js"),
  "utf8"
);

function pattern(source) {
  const match = source.match(
    /^const CHECKOUT_URL_PATTERN = (\/.+\/);$/m
  );
  assert.ok(match, "Missing URL validation contract");
  return vm.runInNewContext(match[1]);
}

const a = pattern(adapter);
const b = pattern(checkout);

test("current Flutterwave hosted URL accepted", () => {
  const url =
    "https://checkout.flutterwave.com/v3/hosted/pay/test123";
  assert.ok(a.test(url));
  assert.ok(b.test(url));
});

test("approved query parameters accepted", () => {
  const url =
    "https://checkout.flutterwave.com/v3/hosted/pay/test123?x=1&y=2";
  assert.ok(a.test(url));
  assert.ok(b.test(url));
});

test("approved legacy checkout URL accepted", () => {
  const url =
    "https://checkout-v2.dev-flutterwave.com/pay/test123";
  assert.ok(a.test(url));
  assert.ok(b.test(url));
});

test("unapproved URL formats rejected by both layers", () => {
  const denied = [
    "http://checkout.flutterwave.com/v3/hosted/pay/test",
    "https://evil.example/v3/hosted/pay/test",
    "https://checkout.flutterwave.com.evil.example/v3/hosted/pay/test",
    "https://checkout.flutterwave.com:444/v3/hosted/pay/test",
    "https://user@checkout.flutterwave.com/v3/hosted/pay/test",
    "https://checkout.flutterwave.com/other/test",
    "https://checkout.flutterwave.com/v3/hosted/pay/test#fragment",
    "https://checkout.flutterwave.com/v3/hosted/pay/test?x=a+b",
    "https://checkout.flutterwave.com/v3/hosted/pay/"
  ];
  for (const url of denied) {
    assert.equal(a.test(url), false, url);
    assert.equal(b.test(url), false, url);
  }
});

test("JavaScript validation patterns are identical", () => {
  assert.equal(a.source, b.source);
});
