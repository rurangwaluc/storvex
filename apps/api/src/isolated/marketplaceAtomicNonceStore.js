"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const ID = /^[A-Za-z0-9_-]{1,80}$/;

function deny() {
  throw new Error("MARKETPLACE_NONCE_STORE_DENIED");
}

function createMarketplaceAtomicNonceStore({
  directory,
  now = () => Date.now(),
} = {}) {
  if (
    typeof directory !== "string" ||
    !path.isAbsolute(directory) ||
    typeof now !== "function"
  ) {
    deny();
  }

  const info = fs.lstatSync(directory);

  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    (info.mode & 0o777) !== 0o700 ||
    info.uid !== process.getuid()
  ) {
    deny();
  }

  return Object.freeze({
    async consumeNonce({
      sender,
      receiver,
      nonce,
      expiresAt,
    } = {}) {
      if (
        !ID.test(sender || "") ||
        !ID.test(receiver || "") ||
        !ID.test(nonce || "") ||
        !Number.isSafeInteger(expiresAt)
      ) {
        deny();
      }

      const current = now();

      if (
        !Number.isSafeInteger(current) ||
        expiresAt <= current ||
        expiresAt > current + 30000
      ) {
        deny();
      }

      const digest = createHash("sha256")
        .update(JSON.stringify([
          sender,
          receiver,
          nonce,
        ]))
        .digest("hex");

      const filename = path.join(directory, digest);

      try {
        const fd = fs.openSync(
          filename,
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          fs.constants.O_WRONLY |
          (fs.constants.O_NOFOLLOW || 0),
          0o600
        );

        try {
          fs.writeSync(fd, String(expiresAt));
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }

        return true;
      } catch (error) {
        if (error?.code === "EEXIST") {
          return false;
        }

        deny();
      }
    },
  });
}

module.exports = Object.freeze({
  createMarketplaceAtomicNonceStore,
});
