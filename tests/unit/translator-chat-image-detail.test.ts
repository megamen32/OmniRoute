/**
 * Codex (codex-rs) sends image parts with detail "original". The Chat Completions
 * wire accepts only auto|low|high, so the Responses -> Chat translator degrades
 * "original" to "high" and drops unknown values. Without this, MiniMax answers
 * 400 "invalid image detail: original" and every replay of a Codex session that
 * carries an image fails — the session stops resuming.
 */
import test from "node:test";
import assert from "node:assert/strict";

const { openaiResponsesToOpenAIRequest } =
  await import("../../open-sse/translator/request/openai-responses.ts");

const IMAGE = `data:image/png;base64,${"A".repeat(64)}`;

function translateUserImage(detail: unknown): Record<string, unknown> {
  const result = openaiResponsesToOpenAIRequest(
    "minimax/MiniMax-M3.1-Flash",
    {
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: "look" },
            { type: "input_image", image_url: IMAGE, detail },
          ],
        },
      ],
    },
    false,
    {}
  ) as Record<string, unknown>;
  const messages = result.messages as Record<string, unknown>[];
  const content = messages[0].content as Record<string, unknown>[];
  const imagePart = content.find((part) => part.type === "image_url") as Record<string, unknown>;
  return imagePart.image_url as Record<string, unknown>;
}

test("chat image detail: codex-rs 'original' degrades to 'high'", () => {
  assert.equal(translateUserImage("original").detail, "high");
});

test("chat image detail: chat-native values pass through unchanged", () => {
  assert.equal(translateUserImage("auto").detail, "auto");
  assert.equal(translateUserImage("low").detail, "low");
  assert.equal(translateUserImage("high").detail, "high");
});

test("chat image detail: unknown values are dropped so the provider default applies", () => {
  assert.equal(translateUserImage("ultra").detail, undefined);
  assert.equal(translateUserImage(7).detail, undefined);
});

test("chat image detail: a missing detail stays missing", () => {
  assert.equal(translateUserImage(undefined).detail, undefined);
});

test("chat image detail: tool-output images are degraded too", () => {
  const result = openaiResponsesToOpenAIRequest(
    "minimax/MiniMax-M3.1-Flash",
    {
      input: [
        { type: "function_call", call_id: "call_1", name: "view_image", arguments: "{}" },
        {
          type: "function_call_output",
          call_id: "call_1",
          output: [{ type: "input_image", image_url: IMAGE, detail: "original" }],
        },
      ],
    },
    false,
    {}
  ) as Record<string, unknown>;
  const messages = result.messages as Record<string, unknown>[];
  const imageMsg = messages.find(
    (message) =>
      Array.isArray(message.content) &&
      (message.content as Record<string, unknown>[]).some((part) => part.type === "image_url")
  );
  assert.ok(imageMsg, "the image must ride a following multimodal user message");
  const content = imageMsg.content as Record<string, unknown>[];
  const imagePart = content.find((part) => part.type === "image_url") as Record<string, unknown>;
  assert.equal((imagePart.image_url as Record<string, unknown>).detail, "high");
});
