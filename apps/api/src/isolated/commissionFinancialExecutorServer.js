"use strict";

const http = require("node:http");
const fs = require("node:fs");
const { createHash } = require("node:crypto");

const MAX_BYTES = 16384;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function deny() {
  throw new Error("MARKETPLACE_EXECUTOR_REQUEST_DENIED");
}

function createCommissionFinancialExecutorServer({
  runtime,
  authenticator,
  socketPath,
} = {}) {
  if (
    typeof runtime?.executeProtectedApproval !== "function" ||
    typeof authenticator?.verify !== "function" ||
    typeof socketPath !== "string" ||
    !socketPath.startsWith("/") ||
    socketPath.length > 100
  ) {
    deny();
  }

  let listening = false;

  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");

    const reject = (status = 403) => {
      if (res.writableEnded) return;
      res.writeHead(status);
      res.end(JSON.stringify({
        code: "MARKETPLACE_EXECUTOR_REQUEST_DENIED",
      }));
    };

    if (
      req.method !== "POST" ||
      req.url !== "/internal/commission/execute-approval"
    ) {
      req.resume();
      return reject(404);
    }

    try {
      const chunks = [];
      let size = 0;

      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BYTES) {
          req.destroy();
          return;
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
        !parsed.payload ||
        typeof parsed.payload !== "object" ||
        Array.isArray(parsed.payload)
      ) {
        deny();
      }

      const digest = createHash("sha256")
        .update(JSON.stringify(parsed.payload))
        .digest("hex");

      if (
        parsed.request.operation !== "execute-approval" ||
        parsed.request.payloadDigest !== digest
      ) {
        deny();
      }

      const verified = await authenticator.verify(parsed.request);

      if (
        verified?.authenticated !== true ||
        verified.operation !== "execute-approval" ||
        verified.payloadDigest !== digest
      ) {
        deny();
      }

      const payload = parsed.payload;

      if (
        typeof payload.effectiveFrom !== "string" ||
        !ISO.test(payload.effectiveFrom)
      ) {
        deny();
      }

      const effectiveFrom = new Date(payload.effectiveFrom);

      if (
        !Number.isFinite(effectiveFrom.getTime()) ||
        effectiveFrom.toISOString() !== payload.effectiveFrom
      ) {
        deny();
      }

      const result = await runtime.executeProtectedApproval({
        actor: payload.actor,
        expectedTenantId: payload.expectedTenantId,
        policyId: payload.policyId,
        effectiveFrom,
        proof: payload.proof,
      });

      if (
        result?.approvalRecorded !== true ||
        result?.financialOperationsEnabled !== false ||
        result?.ledgerPostingAuthorized !== false
      ) {
        deny();
      }

      res.writeHead(200);
      res.end(JSON.stringify(result));
    } catch {
      reject();
    }
  });

  return Object.freeze({
    async listen() {
      if (listening || fs.existsSync(socketPath)) {
        deny();
      }

      await new Promise((resolve, reject) => {
        const onError = error => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(socketPath);
      });

      try {
        fs.chmodSync(socketPath, 0o600);
        listening = true;
      } catch (error) {
        await new Promise(resolve => server.close(resolve));
        throw error;
      }
    },

    async close() {
      if (!listening) return;

      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );

      listening = false;
    },
  });
}

module.exports = Object.freeze({
  createCommissionFinancialExecutorServer,
});
