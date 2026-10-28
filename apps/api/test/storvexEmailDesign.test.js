"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  brandedEmail,
  buildBrandedOtpEmail,
} = require("../src/modules/notifications/storvexEmailDesign");

test("all four OTP purposes have branded HTML and text", () => {
  for (const purpose of [
    "signup",
    "login",
    "retail",
    "verification",
  ]) {
    const email = buildBrandedOtpEmail({
      code: "123456",
      ttlMinutes: 10,
      purpose,
    });

    assert.match(email.text, /123456/);
    assert.match(email.text, /10 minutes/);
    assert.match(email.html, /123456/);
    assert.match(email.html, /storvex-header-tricolor.png/);
    assert.match(email.html, /#f5f6f8/);
    assert.match(email.html, /Security reminder/);
    assert.match(email.html, /viewport/);
    assert.match(email.html, /<table/);
  }
});

test("OTP inputs fail closed", () => {
  for (const value of [
    { code: "<script>", ttlMinutes: 10 },
    { code: "12345", ttlMinutes: 10 },
    { code: "123456", ttlMinutes: 0 },
    { code: "123456", ttlMinutes: 61 },
    { code: "123456", ttlMinutes: 10, purpose: "unknown" },
  ]) {
    assert.throws(() => buildBrandedOtpEmail(value));
  }
});

test("shared layout escapes branded headings", () => {
  const html = brandedEmail({
    preview: "A < B",
    eyebrow: "Notification",
    heading: "<unsafe>",
    bodyHtml: "<p>Safe prebuilt content</p>",
  });

  assert.match(html, /&lt;unsafe&gt;/);
  assert.doesNotMatch(html, /<unsafe>/);
  assert.match(html, /A &lt; B/);
});
