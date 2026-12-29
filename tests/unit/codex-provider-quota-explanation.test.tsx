import React from "react";
import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { NextIntlClientProvider } from "next-intl";
import en from "../../src/i18n/messages/en.json";
import CodexAccountDetails from "../../src/app/(dashboard)/dashboard/providers/[id]/components/CodexAccountDetails";

it("shows the quota-protection explanation on the Codex account row", () => {
  const pool = {
    parentConnectionId: "codex-a",
    aggregate: { status: "available", limitedChildCount: 0 },
    children: [{
      key: { parentConnectionId: "codex-a", scope: "codex" },
      unavailable: false,
      cooldown: { active: false, rateLimitedUntil: null },
      quota: { exhaustedWindow: null, observedAt: null, windows: { "5h": null, "7d": null } },
    }],
  } as never;
  render(
    <NextIntlClientProvider locale="en" messages={{ providers: en.providers }} timeZone="UTC">
      <CodexAccountDetails pool={pool} />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(/quota protection uses your configured/i)).toBeInTheDocument();
});
