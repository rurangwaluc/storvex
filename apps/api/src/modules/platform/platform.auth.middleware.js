const jwt = require("jsonwebtoken");
const prisma = require("../../config/database");

const {
  getPlatformLegacyJwtSecret,
} = require("./platformLegacyJwtSecret");

function getPlatformJwtSecret() {
  return getPlatformLegacyJwtSecret();
}

function getBearerToken(req) {
  const header = req.headers.authorization || req.headers.Authorization || "";
  const value = String(header || "").trim();

  if (!value) return null;

  if (value.toLowerCase().startsWith("bearer ")) {
    return value.slice(7).trim();
  }

  return null;
}

/*
 * Optional migration verifier supplied by trusted server startup.
 * No environment-driven automatic activation.
 * Commission approval must use its separate RS256-only authority.
 */
const {
  getPlatformJwtMigrationState,
  setPlatformJwtMigrationVerifier,
} = require("./platformJwtMigrationState");

function configurePlatformAuthMigration(verifier) {
  if (
    verifier !== null &&
    (
      typeof verifier !== "object" ||
      typeof verifier.verify !== "function"
    )
  ) {
    throw new TypeError("PLATFORM_AUTH_MIGRATION_CONFIG_INVALID");
  }

  setPlatformJwtMigrationVerifier(verifier);
}

async function requirePlatformAuth(req, res, next) {
  try {
    const token = getBearerToken(req);

    if (!token) {
      return res.status(401).json({
        message: "Platform authentication token is required",
        code: "PLATFORM_TOKEN_REQUIRED",
      });
    }

    let decoded;

    try {
      const { verifier } = getPlatformJwtMigrationState();
      if (verifier) {
        const verified = verifier.verify(token);

        if (
          !verified ||
          typeof verified.platformUserId !== "string" ||
          !/^[A-Za-z0-9_-]{1,64}$/.test(verified.platformUserId) ||
          !["RS256", "LEGACY_HS256"].includes(
            verified.credentialVersion
          )
        ) {
          throw new Error("PLATFORM_TOKEN_INVALID");
        }

        decoded = {
          sub: verified.platformUserId,
          userId: verified.platformUserId,
          scope: "PLATFORM",
          tokenType: "PLATFORM_ACCESS",
        };
      } else {
        // Legacy credentials are required only for legacy verification.
        // RS256-only migration must not depend on an HS256 secret.
        const secret = getPlatformJwtSecret();

        if (!secret) {
          return res.status(500).json({
            message: "Platform JWT secret is not configured",
            code: "PLATFORM_JWT_SECRET_MISSING",
          });
        }

        decoded = jwt.verify(token, secret, {
          algorithms: ["HS256"],
        });
      }
    } catch {
      return res.status(401).json({
        message: "Invalid or expired platform token",
        code: "PLATFORM_TOKEN_INVALID",
      });
    }

    if (
      decoded?.scope !== "PLATFORM" ||
      decoded?.tokenType !== "PLATFORM_ACCESS"
    ) {
      return res.status(403).json({
        message: "This token is not allowed to access platform routes",
        code: "PLATFORM_TOKEN_SCOPE_INVALID",
      });
    }

    const platformUserId = decoded.userId || decoded.sub;

    if (!platformUserId) {
      return res.status(401).json({
        message: "Invalid platform token payload",
        code: "PLATFORM_TOKEN_PAYLOAD_INVALID",
      });
    }

    const platformUser = await prisma.platformUser.findFirst({
      where: {
        id: platformUserId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        lastLoginAt: true,
      },
    });

    if (!platformUser) {
      return res.status(401).json({
        message: "Platform user not found or inactive",
        code: "PLATFORM_USER_NOT_ALLOWED",
      });
    }

    req.platformUser = platformUser;

    return next();
  } catch (err) {
    console.error("requirePlatformAuth error:", err);

    return res.status(500).json({
      message: "Platform authentication failed",
      code: "PLATFORM_AUTH_FAILED",
    });
  }
}

function requirePlatformRole(...roles) {
  const allowedRoles = roles.map((role) => String(role).toUpperCase());

  return (req, res, next) => {
    const role = String(req.platformUser?.role || "").toUpperCase();

    if (!role || !allowedRoles.includes(role)) {
      return res.status(403).json({
        message: "Platform access denied",
        code: "PLATFORM_ROLE_DENIED",
      });
    }

    return next();
  };
}

module.exports = {
  requirePlatformAuth,
  authenticatePlatform: requirePlatformAuth,
  requirePlatformRole,
  configurePlatformAuthMigration,
};
