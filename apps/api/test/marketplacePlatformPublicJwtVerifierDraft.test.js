"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } =
  require("node:crypto");

const {
  createMarketplacePlatformPublicJwtVerifierDraft,
} = require(
  "../src/modules/marketplace/marketplacePlatformPublicJwtVerifierDraft"
);

const { publicKey, privateKey } =
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

const publicPem = publicKey.export({
  type: "spki",
  format: "pem",
});

const nowSeconds = 1800000000;
const now = () => nowSeconds * 1000;

const validClaims = {
  sub: "owner-hw",
  userId: "owner-hw",
  scope: "PLATFORM",
  tokenType: "PLATFORM_ACCESS",
};

function sign(claims = validClaims, options = {}) {
  return jwt.sign(
    claims,
    privateKey,
    {
      algorithm: "RS256",
      noTimestamp: false,
      expiresIn: "12h",
      ...options,
    }
  );
}

function verifier(key = publicPem) {
  return createMarketplacePlatformPublicJwtVerifierDraft({
    publicKey: key,
    now,
  });
}

function fixedSign(claims = validClaims) {
  return jwt.sign({
    ...claims,
    iat: nowSeconds,
  }, privateKey, {
    algorithm: "RS256",
    expiresIn: "12h",
  });
}

test("accepts correctly signed RS256 Platform token", () => {
  const result = verifier().verify(fixedSign());
  assert.deepEqual(result, {
    platformUserId: "owner-hw",
  });
  assert.equal(Object.isFrozen(result), true);
});

test("rejects HS256 even with a valid symmetric signature", () => {
  const token = jwt.sign({
    ...validClaims,
    iat: nowSeconds,
  }, "x".repeat(40), {
    algorithm: "HS256",
    expiresIn: "12h",
  });

  assert.throws(() => verifier().verify(token));
});

test("rejects token signed with another private key", () => {
  const other = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });

  const token = jwt.sign({
    ...validClaims,
    iat: nowSeconds,
  }, other.privateKey, {
    algorithm: "RS256",
    expiresIn: "12h",
  });

  assert.throws(() => verifier().verify(token));
});

test("rejects inappropriate scope", () => {
  assert.throws(() => verifier().verify(fixedSign({
    ...validClaims,
    scope: "TENANT",
  })));
});

test("rejects mismatched subject and user ID", () => {
  assert.throws(() => verifier().verify(fixedSign({
    ...validClaims,
    userId: "different-user",
  })));
});

test("rejects expired token", () => {
  const token = jwt.sign({
    ...validClaims,
    iat: nowSeconds - 1000,
    exp: nowSeconds - 100,
  }, privateKey, {
    algorithm: "RS256",
  });

  assert.throws(() => verifier().verify(token));
});

test("rejects missing required token type", () => {
  const { tokenType, ...claims } = validClaims;
  assert.throws(() => verifier().verify(fixedSign(claims)));
});

test("rejects private-key input", () => {
  const privatePem = privateKey.export({
    type: "pkcs8",
    format: "pem",
  });

  assert.throws(() => verifier(privatePem));
});

test("rejects symmetric key as verifier configuration", () => {
  assert.throws(() => verifier("x".repeat(64)));
});

test("rejects missing token", () => {
  assert.throws(() => verifier().verify(""));
});

test("verifier exposes no signing operation", () => {
  const instance = verifier();
  assert.equal(instance.sign, undefined);
  assert.equal(instance.issueApprovalProof, undefined);
});
