"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createSubscriptionResendSender,
} = require("../src/modules/notifications/subscriptionResendAdapter");

const enabledEnv = {
  STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "true",
  RESEND_API_KEY: "re_FAKE_UNIT_TEST",
  RESEND_FROM: "STORVEX <test@example.com>",
};

const email = {
  to: "owner@example.com",
  subject: "STORVEX payment confirmed",
  text: "Your payment is confirmed.",
  html: "<p>Your payment is confirmed.</p>",
  idempotencyKey: "a".repeat(64),
};

test("subscription delivery is disabled by default", async () => {
  let constructed = false;

  class FakeResend {
    constructor() {
      constructed = true;
    }
  }

  const send = createSubscriptionResendSender({
    env: {},
    ResendClass: FakeResend,
  });

  assert.deepEqual(await send(email), {
    sent: false,
    reason: "SUBSCRIPTION_EMAIL_DELIVERY_DISABLED",
  });

  assert.equal(constructed, false);
});

test("missing provider configuration fails closed", () => {
  assert.throws(
    () => createSubscriptionResendSender({
      env: {
        STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED: "true",
      },
    }),
    /configuration missing/
  );
});

test("Resend receives the stable idempotency key", async () => {
  let captured = null;

  class FakeResend {
    constructor(apiKey) {
      assert.equal(apiKey, enabledEnv.RESEND_API_KEY);

      this.emails = {
        send: async (payload, options) => {
          captured = { payload, options };
          return {
            data: { id: "fake-resend-message-1" },
            error: null,
          };
        },
      };
    }
  }

  const send = createSubscriptionResendSender({
    env: enabledEnv,
    ResendClass: FakeResend,
  });

  const result = await send(email);

  assert.equal(result.sent, true);
  assert.equal(result.messageId, "fake-resend-message-1");
  assert.equal(
    captured.options.idempotencyKey,
    email.idempotencyKey
  );
  assert.equal(captured.payload.to, email.to);
  assert.equal(captured.payload.html, email.html);
  assert.equal(
    captured.payload.from,
    enabledEnv.RESEND_FROM
  );
});

test("provider rejection cannot be marked sent", async () => {
  class FakeResend {
    constructor() {
      this.emails = {
        send: async () => ({
          data: null,
          error: {
            name: "rate_limit_exceeded",
            message: "Simulated rate limit",
          },
        }),
      };
    }
  }

  const send = createSubscriptionResendSender({
    env: enabledEnv,
    ResendClass: FakeResend,
  });

  const result = await send(email);

  assert.equal(result.sent, false);
  assert.equal(result.reason, "rate_limit_exceeded");
});

test("provider success without message ID fails closed", async () => {
  class FakeResend {
    constructor() {
      this.emails = {
        send: async () => ({
          data: {},
          error: null,
        }),
      };
    }
  }

  const send = createSubscriptionResendSender({
    env: enabledEnv,
    ResendClass: FakeResend,
  });

  assert.equal((await send(email)).sent, false);
});

test("invalid email identity never calls provider", async () => {
  let calls = 0;

  class FakeResend {
    constructor() {
      this.emails = {
        send: async () => {
          calls++;
          return { data: { id: "fake-id" } };
        },
      };
    }
  }

  const send = createSubscriptionResendSender({
    env: enabledEnv,
    ResendClass: FakeResend,
  });

  await assert.rejects(
    send({
      ...email,
      idempotencyKey: "invalid",
    }),
    /Invalid subscription email payload/
  );

  assert.equal(calls, 0);
});

test("retries preserve the same provider identity", async () => {
  const keys = [];

  class FakeResend {
    constructor() {
      this.emails = {
        send: async (_payload, options) => {
          keys.push(options.idempotencyKey);
          return {
            data: { id: "same-provider-id" },
          };
        },
      };
    }
  }

  const send = createSubscriptionResendSender({
    env: enabledEnv,
    ResendClass: FakeResend,
  });

  await send(email);
  await send(email);

  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});
