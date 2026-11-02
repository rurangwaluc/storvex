"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const {
  createMarketplaceCommissionProofAuthorityV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionProofAuthorityV2"
);

const {
  verifyApprovalProofV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const SECRET =
  "fictional-storvex-hg-platform-secret-2026";
const KEY = Buffer.alloc(32, 0x63);
const NOW = Date.parse("2026-10-30T10:00:00.000Z");
const EFFECTIVE = "2030-01-01T00:00:00.000Z";

function fixture({
  role = "PLATFORM_OWNER",
  active = true,
  tenantId = "tenant-A",
  status = "DRAFT",
} = {}) {
  const counts = { users: 0, policies: 0 };

  const authority =
    createMarketplaceCommissionProofAuthorityV2({
      platformJwtSecret: SECRET,
      proofSigningKey: KEY,
      now: () => NOW,
      reader: {
        platformUser: {
          async findUnique({ where }) {
            counts.users++;
            return {
              id: where.id,
              role,
              isActive: active,
            };
          },
        },
        marketplaceCommissionPolicy: {
          async findUnique() {
            counts.policies++;
            return {
              id: "policy-hg",
              tenantId,
              status,
            };
          },
        },
      },
    });

  const token = jwt.sign(
    {
      sub: "owner-hg",
      userId: "owner-hg",
      scope: "PLATFORM",
      tokenType: "PLATFORM_ACCESS",
      iat: Math.floor(NOW / 1000),
    },
    SECRET,
    {
      algorithm: "HS256",
      expiresIn: "12h",
    }
  );

  const input = {
    platformAccessToken: token,
    expectedTenantId: "tenant-A",
    policyId: "policy-hg",
    effectiveFrom: EFFECTIVE,
  };

  return { authority, input, counts };
}

async function denied(authority, input) {
  await assert.rejects(
    authority.issueApprovalProof(input),
    {
      code:
        "MARKETPLACE_APPROVAL_V2_AUTHORITY_DENIED",
    }
  );
}

test("active owner receives tenant-bound V2 proof", async () => {
  const { authority, input } = fixture();
  const proof = await authority.issueApprovalProof(input);

  assert.equal(proof.actorId, "owner-hg");
  assert.equal(proof.tenantId, "tenant-A");
  assert.equal(proof.policyId, "policy-hg");

  assert.equal(
    verifyApprovalProofV2({
      proof,
      verificationKey: KEY,
      expectedTenantId: "tenant-A",
      now: NOW,
    }),
    true
  );
});

test("wrong selected tenant denied", async () => {
  const { authority, input } = fixture();
  await denied(authority, {
    ...input,
    expectedTenantId: "tenant-B",
  });
});

test("policy from another tenant denied", async () => {
  const { authority, input } = fixture({
    tenantId: "tenant-B",
  });
  await denied(authority, input);
});

test("missing tenant denied before queries", async () => {
  const { authority, input, counts } = fixture();
  await denied(authority, {
    ...input,
    expectedTenantId: "",
  });

  assert.equal(counts.users, 0);
  assert.equal(counts.policies, 0);
});

test("inactive owner denied", async () => {
  const { authority, input } = fixture({
    active: false,
  });
  await denied(authority, input);
});

test("platform admin denied", async () => {
  const { authority, input } = fixture({
    role: "PLATFORM_ADMIN",
  });
  await denied(authority, input);
});

test("approved policy denied", async () => {
  const { authority, input } = fixture({
    status: "APPROVED",
  });
  await denied(authority, input);
});

test("forged JWT denied before queries", async () => {
  const { authority, input, counts } = fixture();
  await denied(authority, {
    ...input,
    platformAccessToken: "aaa.bbb.ccc",
  });

  assert.equal(counts.users, 0);
  assert.equal(counts.policies, 0);
});

test("caller actor object cannot replace JWT actor", async () => {
  const { authority, input } = fixture();
  const proof = await authority.issueApprovalProof({
    ...input,
    actor: {
      platformUserId: "attacker",
      role: "PLATFORM_OWNER",
    },
  });

  assert.equal(proof.actorId, "owner-hg");
});

test("V1 signing API remains unchanged", () => {
  const original = require(
    "../src/modules/marketplace/marketplaceCommissionApprovalProof"
  );

  assert.equal(original.VERSION, "STORVEX_APPROVAL_V1");
});
