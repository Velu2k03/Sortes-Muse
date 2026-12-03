import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = (rel: string) =>
  readFileSync(path.resolve(process.cwd(), rel), "utf8");

const stripComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("Fix 4: homepage scroll-reveal sections stay visible at rest (no opacity: 0)", () => {
  it("src/app/page.tsx never hides reveal sections with opacity: 0", () => {
    const page = stripComments(src("src/app/page.tsx"));
    expect(page).not.toMatch(/opacity:\s*0\b/);
    expect(page).toContain("fadeUpFor");
    expect(page).toContain("fadeInFor");
    expect(page).toContain("riseSoftFor");
  });

  it("src/components/SampleReading.tsx never hides sample heading or body with opacity: 0", () => {
    const sample = stripComments(src("src/components/SampleReading.tsx"));
    expect(sample).not.toMatch(/opacity:\s*0\b/);
  });
});
