import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";

// UX audit Phase 2, F11 (2026-11-16): every interactive element is
// at least 44px tall (WCAG 2.1 AA target size, 44x44 CSS px). The
// Phase 1 crawl measured these below the bar: header nav menu
// buttons 20px, pricing Monthly/Annual toggle 38px, tier "Not yet
// open" buttons 32px, horoscope steppers 36px. The footer links
// (36px) and the header Sign in link (32px) were the same class of
// problem and are fixed here too. This test pins the minimum on the
// source, so a later edit cannot silently shrink a target again.

const src = (rel: string) =>
  readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("F11: tap targets are at least 44px", () => {
  it("header nav triggers and Journal link are 44px", () => {
    const header = src("src/components/Header.tsx");
    // clsx (pick-ui-library gap, 2026-11-17): the nav links share
    // one base through clsx instead of two duplicated full strings,
    // so the tap-target classes are asserted in their new shape:
    // the shared base carries min-h-11 in both states, and each
    // state adds only its colour/weight branch.
    expect(header).toContain(
      '"inline-flex min-h-11 items-center px-2 text-sm",',
    );
    expect(header).toContain('"font-semibold text-goldbright"');
    expect(header).toContain(
      '"text-cream/80 transition hover:text-goldbright"',
    );
  });

  it("header Sign in link is 44px", () => {
    const header = src("src/components/Header.tsx");
    expect(header).toContain("hidden min-h-11 items-center rounded-full px-4 py-1.5");
  });

  it("pricing Monthly/Annual toggle is 44px", () => {
    const pricing = src("src/components/PricingClient.tsx");
    // Sliding pill (2026-11-17): both buttons share one base
    // string now, so the count locks min-h-11 on both of them.
    expect(
      pricing.match(
        /relative z-1 min-h-11 rounded-full bg-transparent px-5 py-2/g,
      )?.length,
    ).toBe(2);
  });

  it("pricing tier and top-up buttons are 44px", () => {
    const pricing = src("src/components/PricingClient.tsx");
    // The Astryx Button takes className through to the <button>,
    // and min-height wins over its 32px default when larger.
    // Velu 2026-11-17: the tier button now carries mt-6 as well,
    // because the old mt-auto spacer is gone with the equal-height
    // cards; it is still min-h-11, still 44px.
    expect(pricing).toContain('className="mt-6 min-h-11"');
    expect(pricing).toContain('className="mt-4 min-h-11"');
  });

  it("horoscope steppers are 44px", () => {
    const wheel = src("src/components/OptionWheel.tsx");
    expect(wheel).toContain("h-11 w-11 rounded-full");
    expect(wheel).not.toContain("h-9 w-9 rounded-full");
  });

  it("footer links are 44px", () => {
    const footer = src("src/components/Footer.tsx");
    expect(footer).toContain("inline-flex min-h-11 items-center py-2 text-cream/80");
    expect(footer).not.toContain('className="inline-block py-2 text-cream/80');
  });

  it("mobile drawer BranchedMenu rows and section headers are at least 44px", () => {
    const menu = src("src/components/BranchedMenu.tsx");
    const header = src("src/components/Header.tsx");
    expect(menu).toContain("rowHeight = 44,");
    expect(menu).toContain("[height:var(--bm-row)]");
    expect(menu).toContain("flex min-h-11 cursor-pointer items-center");
    expect(header).not.toMatch(/rowHeight=\{/);
  });

  it("spreads detail link, disclosure summaries, and cost link are 44px", () => {
    const spreads = src("src/app/spreads/SpreadsClient.tsx");
    expect(spreads).toContain(
      'className="mt-1 inline-flex min-h-11 items-center text-left text-sm font-semibold text-goldbright underline underline-offset-4"',
    );
    expect(
      spreads.match(
        /<summary className="min-h-11 cursor-pointer py-3\.5 text-xs font-semibold text-goldbright">/g,
      )?.length,
    ).toBe(2);
    expect(spreads).toContain(
      'href="/faq#what-does-each-reading-cost" className="inline-flex min-h-11 items-center font-semibold text-goldbright underline underline-offset-4"',
    );
  });
});
