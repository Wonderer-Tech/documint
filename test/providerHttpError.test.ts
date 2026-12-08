import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProviderRequestError } from "../src/providers/providerHttpError";

test("normalizes provider authentication and permission errors", () => {
  assert.match(
    normalizeProviderRequestError(
      { response: { status: 401, data: { error: { message: "bad key" } } } },
      "Example",
    ).message,
    /authentication failed.*bad key/i,
  );

  assert.match(
    normalizeProviderRequestError(
      { response: { status: 403, data: { message: "no access" } } },
      "Example",
    ).message,
    /access denied.*no access/i,
  );
});

test("normalizes gateway statusCode and numeric-string status shapes", () => {
  assert.match(
    normalizeProviderRequestError(
      { statusCode: "401", message: "gateway rejected key" },
      "Custom gateway",
    ).message,
    /authentication failed.*gateway rejected key/i,
  );

  assert.match(
    normalizeProviderRequestError(
      {
        response: {
          status: "503",
          data: { message: "gateway unavailable" },
        },
      },
      "Custom gateway",
    ).message,
    /server error \(503\).*gateway unavailable.*retried/i,
  );
});

test("normalizes exhausted rate-limit and server failures", () => {
  assert.match(
    normalizeProviderRequestError(
      { response: { status: 429, data: { detail: "slow down" } } },
      "Example",
    ).message,
    /rate limit exceeded.*retried/i,
  );

  assert.match(
    normalizeProviderRequestError(
      { response: { status: 503, data: { error: "temporarily unavailable" } } },
      "Example",
    ).message,
    /server error.*temporarily unavailable.*retried/i,
  );
});

test("normalizes network timeout failures but preserves ordinary errors", () => {
  assert.match(
    normalizeProviderRequestError(
      { code: "ETIMEDOUT", message: "socket timeout" },
      "Example",
    ).message,
    /timed out after retrying/i,
  );

  const original = new Error("parser failed");
  assert.equal(normalizeProviderRequestError(original, "Example"), original);
});

test("preserves cancellation identity", () => {
  const cancelled = new Error("cancelled");
  cancelled.name = "AbortError";
  assert.equal(normalizeProviderRequestError(cancelled, "Example"), cancelled);
});

test("local errors do not claim an automatic retry occurred", () => {
  assert.doesNotMatch(normalizeProviderRequestError(
    { code: "ETIMEDOUT", message: "timeout" }, "Ollama", false,
  ).message, /after retrying/i);
  assert.match(normalizeProviderRequestError(
    { response: { status: 503, data: { error: "busy" } } }, "Ollama", false,
  ).message, /not automatically repeated/i);
});
