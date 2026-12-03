import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/AuthProvider", () => ({
  deviceHeldSession: () => true,
  useAuth: () => ({
    user: { id: "user-1", email: "user@example.com" },
    credits: 100,
    freeReadingAvailable: false,
    authFailed: false,
    loading: false,
  }),
}));

vi.mock("next/image", () => ({
  default: (props: Record<string, unknown>) => createElement("img", props),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));

import ReturningHome from "@/components/ReturningHome";

const src = (rel: string) =>
  readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("Fix 9: ReturningHome renders a static layout-matched loading skeleton before client hydration completes", () => {
  it("renders an aria-busy loading section instead of null while !loaded", () => {
    const html = renderToStaticMarkup(createElement(ReturningHome));
    expect(html).not.toBe("");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-label="Loading your home"');
    expect(html).toContain("sm:grid-cols-2");
    expect(html).not.toContain("animate-pulse");
  });

  it("does not return null when !loaded and avoids animate-pulse", () => {
    const code = src("src/components/ReturningHome.tsx");
    expect(code).not.toContain("if (!loaded) return null");
    expect(code).not.toContain("animate-pulse");
  });
});
