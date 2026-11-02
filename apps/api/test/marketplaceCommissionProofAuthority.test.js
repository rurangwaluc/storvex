"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const fs = require("node:fs");

const {
  createMarketplaceCommissionProofAuthority,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofAuthority"
);

const {
  verifyApprovalProof,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProof"
);

const JWT_SECRET = "fictional-platform-secret-for-gu-test-only";
const KEY = Buffer.alloc(32, 0x51);
const NOW = Date.parse("2026-10-30T10:00:00.000Z");
const EFFECTIVE = "2030-01-01T00:00:00.000Z";

function token(overrides = {}) {
  return jwt.sign(
    {
      sub: "owner-gu",
      userId: "owner-gu",
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
      ...overrides,
    },
    JWT_SECRET,
    {
      algorithm: "HS256",
      expiresIn: "12h",
      noTimestamp: false,
    }
  );
}

function fixture({
  user = {
    id: "owner-gu",
    role: "PLATFORM_OWNER",
    isActive: true,
  },
  policy = {
    id: "policy-gu",
    tenantId: "tenant-gu",
    status: "DRAFT",
  },
} = {}) {
  const calls = [];

  const reader = {
    platformUser: {
      async findUnique(input) {
        calls.push(["user", input]);
        return user;
      },
    },
    marketplaceCommissionPolicy: {
      async findUnique(input) {
        calls.push(["policy", input]);
        return policy;
      },
    },
  };

  const authority =
    createMarketplaceCommissionProofAuthority({
      platformJwtSecret: JWT_SECRET,
      proofSigningKey: KEY,
      reader,
      now: () => NOW,
    });

  const request = {
    platformAccessToken: token(),
    policyId: "policy-gu",
    effectiveFrom: EFFECTIVE,
  };

  return { authority, request, calls };
}

async function rejects(authority, request) {
  await assert.rejects(
    authority.issueApprovalProof(request),
    { code: "MARKETPLACE_APPROVAL_AUTHORITY_DENIED" }
  );
}

test("authenticated active owner receives valid proof", async () => {
  const { authority, request, calls } = fixture();
  const proof = await authority.issueApprovalProof(request);

  assert.equal(proof.actorId, "owner-gu");
  assert.equal(proof.policyId, "policy-gu");

  assert.equal(
    verifyApprovalProof({
      proof,
      verificationKey: KEY,
      now: NOW,
    }),
    true
  );

  assert.deepEqual(
    calls.map(call => call[0]),
    ["user", "policy"]
  );
});

test("missing token denied before database access", async () => {
  const { authority, request, calls } = fixture();
  await rejects(authority, {
    ...request,
    platformAccessToken: null,
  });
  assert.equal(calls.length, 0);
});

test("invalid signature denied", async () => {
  const { authority, request, calls } = fixture();
  await rejects(authority, {
    ...request,
    platformAccessToken: token().slice(0, -8) +
      "00000000",
  });
  assert.equal(calls.length, 0);
});

test("wrong token scope denied", async () => {
  const { authority, request, calls } = fixture();
  await rejects(authority, {
    ...request,
    platformAccessToken: token({ scope: "TENANT" }),
  });
  assert.equal(calls.length, 0);
});

test("mismatched user claims denied", async () => {
  const { authority, request, calls } = fixture();
  await rejects(authority, {
    ...request,
    platformAccessToken: token({ userId: "other-user" }),
  });
  assert.equal(calls.length, 0);
});

test("platform administrator cannot issue approval", async () => {
  const { authority, request } = fixture({
    user: {
      id: "owner-gu",
      role: "PLATFORM_ADMIN",
      isActive: true,
    },
  });
  await rejects(authority, request);
});

test("inactive owner denied", async () => {
  const { authority, request } = fixture({
    user: {
      id: "owner-gu",
      role: "PLATFORM_OWNER",
      isActive: false,
    },
  });
  await rejects(authority, request);
});

test("missing tenant policy denied", async () => {
  const { authority, request } = fixture({
    policy: null,
  });
  await rejects(authority, request);
});

test("approved policy cannot receive new proof", async () => {
  const { authority, request } = fixture({
    policy: {
      id: "policy-gu",
      tenantId: "tenant-gu",
      status: "APPROVED",
    },
  });
  await rejects(authority, request);
});

test("policy with mismatched identity denied", async () => {
  const { authority, request } = fixture({
    policy: {
      id: "another-policy",
      tenantId: "tenant-gu",
      status: "DRAFT",
    },
  });
  await rejects(authority, request);
});

test("policy must belong to a valid tenant", async () => {
  const { authority, request } = fixture({
    policy: {
      id: "policy-gu",
      tenantId: "",
      status: "DRAFT",
    },
  });
  await rejects(authority, request);
});

test("caller cannot replace authenticated actor", async () => {
  const { authority, request } = fixture();

  const proof = await authority.issueApprovalProof({
    ...request,
    actor: {
      platformUserId: "attacker",
      role: "PLATFORM_OWNER",
    },
  });

  assert.equal(proof.actorId, "owner-gu");
});

test("malformed effective date denied", async () => {
  const { authority, request } = fixture();
  await rejects(authority, {
    ...request,
    effectiveFrom: "2030-02-30T00:00:00.000Z",
  });
});

test("proof is short-lived and unique", async () => {
  const { authority, request } = fixture();
  const a = await authority.issueApprovalProof(request);
  const b = await authority.issueApprovalProof(request);

  assert.equal(a.expiresAt, Math.floor(NOW / 1000) + 90);
  assert.notEqual(a.nonce, b.nonce);
  assert.notEqual(a.signature, b.signature);
});

test("authority cannot be created with invalid keys", () => {
  assert.throws(
    () => createMarketplaceCommissionProofAuthority({
      platformJwtSecret: "weak",
      proofSigningKey: Buffer.alloc(4),
      reader: {},
    }),
    { code: "MARKETPLACE_APPROVAL_AUTHORITY_DENIED" }
  );
});

test("authority does not import application database", () => {
  const source = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionProofAuthority.js",
    "utf8"
  );

  assert.doesNotMatch(
    source,
    /config\/database|process\.env|DATABASE_URL/
  );

  assert.doesNotMatch(
    source,
    /createMarketplaceCommissionApprovalProvider|new PrismaClient/
  );
});

test("authority is not mounted in application", () => {
  const app = fs.readFileSync(
    "apps/api/src/app.js",
    "utf8"
  );

  assert.doesNotMatch(
    app,
    /marketplaceCommissionProofAuthority/
  );
});
