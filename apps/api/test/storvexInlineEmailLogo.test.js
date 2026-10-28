"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
  LOGO_URL,
  buildBrandedOtpEmail,
  withInlineBrandLogo,
} = require("../src/modules/notifications/storvexEmailDesign");

const EXPECTED_SHA256 =
  "6b5c1d92d0d0ae4cfc4cd384b58324c11" +
  "e4f7f67e38b29b82aab7d910dd10c29";

test("branded OTP includes exact inline PNG", () => {
  const email = buildBrandedOtpEmail({
    code: "123456",
    ttlMinutes: 10,
    purpose: "login",
  });

  assert.ok(email.html.includes(LOGO_URL));

  const delivered = withInlineBrandLogo(email);

  assert.ok(
    delivered.html.includes(
      'src="cid:storvex-official-logo"'
    )
  );
  assert.equal(delivered.html.includes(LOGO_URL), false);
  assert.equal(delivered.attachments.length, 1);

  const logo = delivered.attachments[0];

  assert.equal(logo.contentId, "storvex-official-logo");
  assert.equal(logo.contentType, "image/png");
  assert.equal(
    crypto.createHash("sha256")
      .update(logo.content)
      .digest("hex"),
    EXPECTED_SHA256
  );
  assert.equal(delivered.text, email.text);
});

test("unbranded messages remain unchanged", () => {
  const email = {
    html: "<p>Unrelated email</p>",
    text: "Unrelated email",
  };

  assert.equal(withInlineBrandLogo(email), email);
});

test("missing email content is rejected", () => {
  assert.throws(
    () => withInlineBrandLogo(null),
    /Email content required/
  );
});
