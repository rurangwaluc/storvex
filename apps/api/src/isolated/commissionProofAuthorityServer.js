"use strict";

const http = require("node:http");
const fs = require("node:fs");
const { createHash } = require("node:crypto");

const MAX_BODY_BYTES = 16384;

function createCommissionProofAuthorityServer({
  runtime,
  authenticator,
  socketPath,
} = {}) {
  if (
    typeof runtime?.issueAuthenticatedApprovalProof !== "function" ||
    typeof authenticator?.verify !== "function" ||
    typeof socketPath !== "string" ||
    !socketPath.startsWith("/") ||
    socketPath.length > 100
  ) {
    throw new Error("MARKETPLACE_PROOF_SERVER_CONFIG_DENIED");
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");

    function deny(status = 403) {
      res.writeHead(status);
      res.end(JSON.stringify({
        code: "MARKETPLACE_PROOF_REQUEST_DENIED",
      }));
    }

    if (
      req.method !== "POST" ||
      req.url !== "/internal/commission/approval-proof"
    ) {
      return deny(404);
    }

    const chunks = [];
    let length = 0;

    try {
      for await (const chunk of req) {
        length += chunk.length;

        if (length > MAX_BODY_BYTES) {
          return deny(413);
        }

        chunks.push(chunk);
      }

      const parsed = JSON.parse(
        Buffer.concat(chunks).toString("utf8")
      );

      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        !parsed.request ||
        !parsed.payload
      ) {
        return deny();
      }

      const proof =
        await runtime.issueAuthenticatedApprovalProof({
          request: parsed.request,
          payload: parsed.payload,
          authenticator,
        });

      res.writeHead(200);
      res.end(JSON.stringify({ proof }));
    } catch {
      deny();
    }
  });

  return Object.freeze({
    async listen() {
      if (fs.existsSync(socketPath)) {
        throw new Error("MARKETPLACE_PROOF_SOCKET_EXISTS");
      }

      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(socketPath, resolve);
      });

      fs.chmodSync(socketPath, 0o600);
    },

    async close() {
      await new Promise((resolve, reject) => {
        server.close(error =>
          error ? reject(error) : resolve()
        );
      });
    },
  });
}

module.exports = Object.freeze({
  createCommissionProofAuthorityServer,
});
