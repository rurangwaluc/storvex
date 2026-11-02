"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

const {
  createMarketplacePlatformPublicJwtVerifierDraft,
} = require(
  "../src/modules/marketplace/marketplacePlatformPublicJwtVerifierDraft"
);

const {
  createMarketplaceCommissionPublicKeyProofAuthorityV2Draft,
} = require(
  "../src/modules/marketplace/marketplaceCommissionPublicKeyProofAuthorityV2Draft"
);

const {
  verifyApprovalProofV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const { publicKey, privateKey } =
  generateKeyPairSync("rsa", { modulusLength: 2048 });

const publicPem = publicKey.export({
  type: "spki",
  format: "pem",
});

const clock = 1800000000 * 1000;
const now = () => clock;
const signingKey = Buffer.alloc(32, 0x85);
const effectiveFrom =
  new Date(clock + 86400000).toISOString();

function platformToken(overrides = {}) {
  return jwt.sign({
    sub: "owner-hx",
    userId: "owner-hx",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: Math.floor(clock / 1000),
    ...overrides,
  }, privateKey, {
    algorithm: "RS256",
    expiresIn: "12h",
  });
}

function setup({
  role = "PLATFORM_OWNER",
  active = true,
  tenantId = "tenant-hx",
  status = "DRAFT",
} = {}) {
  const calls = { users: 0, policies: 0 };

  const reader = {
    platformUser: {
      async findUnique({ where }) {
        calls.users++;
        return where.id === "owner-hx"
          ? { id: "owner-hx", role, isActive: active }
          : null;
      },
    },
    marketplaceCommissionPolicy: {
      async findUnique({ where }) {
        calls.policies++;
        return where.id === "policy-hx"
          ? { id: "policy-hx", tenantId, status }
          : null;
      },
    },
  };

  const tokenVerifier =
    createMarketplacePlatformPublicJwtVerifierDraft({
      publicKey: publicPem,
      now,
    });

  const authority =
    createMarketplaceCommissionPublicKeyProofAuthorityV2Draft({
      tokenVerifier,
      proofSigningKey: signingKey,
      reader,
      now,
    });

  const request = {
    platformAccessToken: platformToken(),
    expectedTenantId: "tenant-hx",
    policyId: "policy-hx",
    effectiveFrom,
  };

  return { authority, request, calls };
}

test("valid RS256 token produces tenant-bound V2 proof", async () => {
  const f = setup();
  const proof = await f.authority.issueApprovalProof(f.request);

  assert.equal(proof.actorId, "owner-hx");
  assert.equal(proof.tenantId, "tenant-hx");
  assert.equal(proof.policyId, "policy-hx");
  assert.equal(proof.version, "STORVEX_APPROVAL_V2");

  assert.equal(
    verifyApprovalProofV2({
      proof,
      verificationKey: signingKey,
      expectedTenantId: "tenant-hx",
      now: clock,
    }),
    true
  );
  assert.equal(f.calls.users, 1);
  assert.equal(f.calls.policies, 1);
});

test("HS256 token is rejected before database reads", async () => {
  const f = setup();
  const token = jwt.sign({
    sub: "owner-hx",
    userId: "owner-hx",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: Math.floor(clock / 1000),
  }, "x".repeat(40), {
    algorithm: "HS256",
    expiresIn: "12h",
  });

  await assert.rejects(
    f.authority.issueApprovalProof({
      ...f.request,
      platformAccessToken: token,
    })
  );

  assert.equal(f.calls.users, 0);
  assert.equal(f.calls.policies, 0);
});

test("inactive owner is rejected", async () => {
  const f = setup({ active: false });
  await assert.rejects(
    f.authority.issueApprovalProof(f.request)
  );
});

test("demoted owner is rejected", async () => {
  const f = setup({ role: "PLATFORM_ADMIN" });
  await assert.rejects(
    f.authority.issueApprovalProof(f.request)
  );
});

test("wrong tenant is rejected", async () => {
  const f = setup({ tenantId: "tenant-other" });
  await assert.rejects(
    f.authority.issueApprovalProof(f.request)
  );
});

test("approved policy is rejected", async () => {
  const f = setup({ status: "APPROVED" });
  await assert.rejects(
    f.authority.issueApprovalProof(f.request)
  );
});

test("wrong Platform scope is rejected", async () => {
  const f = setup();
  await assert.rejects(
    f.authority.issueApprovalProof({
      ...f.request,
      platformAccessToken: platformToken({
        scope: "TENANT",
      }),
    })
  );
});

test("mismatched token identity is rejected", async () => {
  const f = setup();
  await assert.rejects(
    f.authority.issueApprovalProof({
      ...f.request,
      platformAccessToken: platformToken({
        userId: "someone-else",
      }),
    })
  );
});

test("missing proof key is rejected", () => {
  const verifier =
    createMarketplacePlatformPublicJwtVerifierDraft({
      publicKey: publicPem,
      now,
    });

  assert.throws(() =>
    createMarketplaceCommissionPublicKeyProofAuthorityV2Draft({
      tokenVerifier: verifier,
      proofSigningKey: undefined,
      reader: {
        platformUser: { findUnique() {} },
        marketplaceCommissionPolicy: { findUnique() {} },
      },
      now,
    })
  );
});

test("authority exposes no Platform JWT signing operation", () => {
  const f = setup();
  assert.equal(f.authority.sign, undefined);
  assert.equal(f.authority.signPlatformToken, undefined);
});

test("proof expires within configured V2 lifetime", async () => {
  const f = setup();
  const proof = await f.authority.issueApprovalProof(f.request);
  assert.equal(
    proof.expiresAt - Math.floor(clock / 1000),
    90
  );
});
