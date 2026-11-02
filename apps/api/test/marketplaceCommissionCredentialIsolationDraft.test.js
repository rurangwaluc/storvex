"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { generateKeyPairSync } = require("node:crypto");

const {
  createMarketplacePlatformJwtKeyringDraft,
} = require(
  "../src/modules/marketplace/marketplacePlatformJwtKeyringDraft"
);

const {
  createMarketplaceCommissionIsolatedAuthorityV2Draft,
} = require(
  "../src/modules/marketplace/marketplaceCommissionIsolatedAuthorityV2Draft"
);

const {
  verifyApprovalProofV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const first = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const second = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const pem = pair => pair.publicKey.export({
  type: "spki",
  format: "pem",
});

const publicKeys = {
  "key-old": pem(first),
  "key-new": pem(second),
};

const issuer = "storvex-platform";
const audience = "storvex-marketplace-approval";
const current = 1800000000;
const now = () => current * 1000;
const proofKey = Buffer.alloc(32, 0x91);

function verifier(keys = publicKeys) {
  return createMarketplacePlatformJwtKeyringDraft({
    publicKeys: keys,
    issuer,
    audience,
    now,
  });
}

function sign({
  pair = first,
  kid = "key-old",
  algorithm = "RS256",
  tokenIssuer = issuer,
  tokenAudience = audience,
  claims = {},
} = {}) {
  const payload = {
    sub: "owner-ib",
    userId: "owner-ib",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: current,
    ...claims,
  };

  return jwt.sign(
    payload,
    algorithm === "HS256"
      ? "test-only-legacy-secret".repeat(3)
      : pair.privateKey,
    {
      algorithm,
      keyid: kid,
      issuer: tokenIssuer,
      audience: tokenAudience,
      expiresIn: "5m",
    }
  );
}

test("old public key verifies old RS256 token", () => {
  assert.equal(
    verifier().verify(sign()).platformUserId,
    "owner-ib"
  );
});

test("new public key verifies rotated RS256 token", () => {
  assert.equal(
    verifier().verify(sign({
      pair: second,
      kid: "key-new",
    })).platformUserId,
    "owner-ib"
  );
});

test("retiring old key invalidates old token", () => {
  const v = verifier({
    "key-new": pem(second),
  });

  assert.throws(() => v.verify(sign()));
});

test("retained new key still verifies new token", () => {
  const v = verifier({
    "key-new": pem(second),
  });

  assert.equal(
    v.verify(sign({
      pair: second,
      kid: "key-new",
    })).platformUserId,
    "owner-ib"
  );
});

test("unknown key ID is rejected", () => {
  assert.throws(() => verifier().verify(sign({
    kid: "unknown",
  })));
});

test("wrong signature for selected key is rejected", () => {
  assert.throws(() => verifier().verify(sign({
    pair: second,
    kid: "key-old",
  })));
});

test("legacy HS256 token is rejected", () => {
  assert.throws(() => verifier().verify(sign({
    algorithm: "HS256",
  })));
});

test("wrong issuer is rejected", () => {
  assert.throws(() => verifier().verify(sign({
    tokenIssuer: "other-platform",
  })));
});

test("wrong audience is rejected", () => {
  assert.throws(() => verifier().verify(sign({
    tokenAudience: "other-service",
  })));
});

test("private JWT key cannot configure verifier", () => {
  const privatePem = first.privateKey.export({
    type: "pkcs8",
    format: "pem",
  });

  assert.throws(() => verifier({
    "key-old": privatePem,
  }));
});

test("legacy JWT without migration claims is rejected", () => {
  const legacy = jwt.sign({
    sub: "owner-ib",
    userId: "owner-ib",
    scope: "PLATFORM",
    tokenType: "PLATFORM_ACCESS",
    iat: current,
  }, "legacy-only-secret".repeat(3), {
    algorithm: "HS256",
    expiresIn: "5m",
  });

  assert.throws(() => verifier().verify(legacy));
});

test("invalid Platform identity is rejected", () => {
  assert.throws(() => verifier().verify(sign({
    claims: { userId: "other-owner" },
  })));
});

function authorityFixture({
  role = "PLATFORM_OWNER",
  active = true,
  tenant = "tenant-ib",
} = {}) {
  let reads = 0;

  const reader = {
    platformUser: {
      async findUnique({ where }) {
        reads++;
        assert.equal(where.id, "owner-ib");
        return {
          id: "owner-ib",
          role,
          isActive: active,
        };
      },
    },
    marketplaceCommissionPolicy: {
      async findUnique({ where }) {
        reads++;
        assert.equal(where.id, "policy-ib");
        return {
          id: "policy-ib",
          tenantId: tenant,
          status: "DRAFT",
        };
      },
    },
  };

  const authority =
    createMarketplaceCommissionIsolatedAuthorityV2Draft({
      publicKeys,
      issuer,
      audience,
      proofSigningKey: proofKey,
      reader,
      now,
    });

  const input = {
    platformAccessToken: sign(),
    expectedTenantId: "tenant-ib",
    policyId: "policy-ib",
    effectiveFrom:
      new Date(now() + 86400000).toISOString(),
  };

  return {
    authority,
    input,
    get reads() { return reads; },
  };
}

test("isolated authority generates valid V2 proof", async () => {
  const f = authorityFixture();
  const proof =
    await f.authority.issueApprovalProof(f.input);

  assert.equal(proof.actorId, "owner-ib");
  assert.equal(proof.tenantId, "tenant-ib");
  assert.equal(f.reads, 2);

  assert.equal(
    verifyApprovalProofV2({
      proof,
      verificationKey: proofKey,
      expectedTenantId: "tenant-ib",
      now: now(),
    }),
    true
  );
});

test("inactive Platform Owner is denied", async () => {
  const f = authorityFixture({ active: false });

  await assert.rejects(
    f.authority.issueApprovalProof(f.input)
  );
});

test("demoted Platform Owner is denied", async () => {
  const f = authorityFixture({
    role: "PLATFORM_ADMIN",
  });

  await assert.rejects(
    f.authority.issueApprovalProof(f.input)
  );
});

test("wrong policy tenant is denied", async () => {
  const f = authorityFixture({
    tenant: "tenant-other",
  });

  await assert.rejects(
    f.authority.issueApprovalProof(f.input)
  );
});

test("missing independent proof key fails closed", () => {
  assert.throws(() =>
    createMarketplaceCommissionIsolatedAuthorityV2Draft({
      publicKeys,
      issuer,
      audience,
      proofSigningKey: undefined,
      reader: {
        platformUser: {
          findUnique() {},
        },
        marketplaceCommissionPolicy: {
          findUnique() {},
        },
      },
      now,
    })
  );
});

test("authority exposes no JWT signing method", () => {
  const f = authorityFixture();

  assert.equal(f.authority.sign, undefined);
  assert.equal(f.authority.signPlatformToken, undefined);
  assert.equal(Object.isFrozen(f.authority), true);
});
