import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ZCODE_HOST_STARTUP_TIMEOUT_MS, DEFAULT_ZCODE_HOST_REQUEST_TIMEOUT_MS } from "../../open-sse/executors/zcode/nativeHostClient.ts";
import { DEFAULT_NATIVE_ZCODE_PROCESS_STARTUP_TIMEOUT_MS } from "../../open-sse/executors/zcode/nativeHostManager.ts";

test("native host timeouts tolerate real cold startup and loaded RPC without dropping to paid API", () => {
  assert.equal(DEFAULT_ZCODE_HOST_STARTUP_TIMEOUT_MS, 45_000);
  assert.equal(DEFAULT_ZCODE_HOST_REQUEST_TIMEOUT_MS, 180_000);
  assert.equal(DEFAULT_NATIVE_ZCODE_PROCESS_STARTUP_TIMEOUT_MS, 300_000);
});
