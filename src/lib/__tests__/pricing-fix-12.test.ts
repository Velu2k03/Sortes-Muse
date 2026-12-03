import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = (rel: string) =>
  readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("Fix 12: /pricing Badge hug, feature bullets, alert role, See top-ups tap target", () => {
  it("Most popular Badge uses self-start so it hugs its label inside VStack", () => {
    const c = src("src/components/PricingClient.tsx");
    expect(c).toContain(
      '<Badge label="Most popular" variant="warning" className="self-start" />',
    );
  });

  it("renders visible gold bullets on both Star and Spark/Moon feature lists", () => {
    const c = src("src/components/PricingClient.tsx");
    expect(
      c.match(/<li key=\{feature\} className="flex items-start gap-2">/g)?.length,
    ).toBe(2);
    expect(
      c.match(/<span aria-hidden="true" className="text-goldbright">•<\/span>/g)?.length,
    ).toBe(2);
  });

  it("checkout error banner announces with role=alert", () => {
    const c = src("src/components/PricingClient.tsx");
    expect(c).toContain(
      '<p role="alert" className="mt-6 text-center text-sm alert-error-text">{error}</p>',
    );
  });

  it("See top-ups anchor meets the 44px minimum tap target height", () => {
    const c = src("src/components/PricingClient.tsx");
    expect(c).toContain(
      '<Link href="#topups-heading" className="inline-flex min-h-11 items-center font-semibold text-goldbright underline">',
    );
  });
});
