"use strict";

function superviseChild(child, options = {}) {
  // A real executor may need to close its Unix socket and disconnect Prisma.
  // Give cooperative shutdown enough time even when the host is under test or
  // deployment load before escalating to SIGKILL.
  const { graceMs = 3000, killMs = 5000 } = options;

  if (
    !child ||
    typeof child.once !== "function" ||
    typeof child.kill !== "function" ||
    !Number.isSafeInteger(graceMs) ||
    !Number.isSafeInteger(killMs) ||
    graceMs < 1 ||
    killMs < 1 ||
    graceMs > 30000 ||
    killMs > 30000
  ) {
    throw new Error("MARKETPLACE_LIFECYCLE_DENIED");
  }

  let settled = false;
  let finish;
  let stopPromise;
  let graceTimer;
  let killTimer;

  const completed = new Promise(resolve => {
    finish = result => {
      if (settled) return;
      settled = true;

      if (graceTimer) clearTimeout(graceTimer);
      if (killTimer) clearTimeout(killTimer);

      resolve(Object.freeze(result));
    };
  });

  child.once("error", () => {
    finish({ status: "failed" });
  });

  child.once("exit", (code, signal) => {
    finish({
      status: "exited",
      code: typeof code === "number" ? code : null,
      signal: signal || null,
    });
  });

  function signalChild(signal) {
    if (settled) return false;

    try {
      return child.kill(signal);
    } catch {
      return false;
    }
  }

  function stop() {
    if (stopPromise) return stopPromise;

    if (!settled) {
      signalChild("SIGTERM");

      graceTimer = setTimeout(() => {
        if (settled) return;

        signalChild("SIGKILL");

        killTimer = setTimeout(() => {
          finish({
            status: "termination_unconfirmed",
          });
        }, killMs);
      }, graceMs);
    }

    stopPromise = completed;
    return stopPromise;
  }

  return Object.freeze({
    completed,
    stop,
  });
}

module.exports = Object.freeze({ superviseChild });
