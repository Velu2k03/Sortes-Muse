import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = (rel: string) =>
  readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("Fix 11: /daily semantics, light hero surface, prose alignment, disabled state", () => {
  it("HoloCard omits role=img and sets aria-hidden=true when non-flippable with empty alt, and /daily passes alt=''", () => {
    const holo = src("src/components/HoloCard.tsx");
    expect(holo).toContain('role={!flippable && !alt ? undefined : "img"}');
    expect(holo).toContain("aria-hidden={!flippable && !alt ? true : undefined}");

    const daily = src("src/app/daily/page.tsx");
    const enlargeButton = daily.match(
      /aria-label=\{`Enlarge \$\{card\.name\}`\}[\s\S]*?<\/button>/,
    );
    expect(enlargeButton).not.toBeNull();
    expect(enlargeButton![0]).toContain("<HoloCard");
    expect(enlargeButton![0]).toContain('alt=""');
    expect(enlargeButton![0]).not.toContain("alt={card.name}");
  });

  it("HoloCard subscribes to prefers-reduced-motion change events and cleans up", () => {
    const holo = src("src/components/HoloCard.tsx");
    expect(holo).toContain('window.matchMedia?.("(prefers-reduced-motion: reduce)")');
    expect(holo).toContain('mq?.addEventListener?.("change", onMotionChange)');
    expect(holo).toContain('mq?.removeEventListener?.("change", onMotionChange)');
  });

  it("/daily hero section renders an elevated bg-panel/60 surface in light mode", () => {
    const daily = src("src/app/daily/page.tsx");
    expect(daily).toContain(
      '<section className="relative w-full overflow-hidden rounded-3xl border border-gold/25 bg-panel/60">',
    );
  });

  it("/daily orientationMeaning prose is left-aligned", () => {
    const daily = src("src/app/daily/page.tsx");
    expect(daily).toContain(
      'className="mx-auto mt-5 max-w-lg text-left leading-relaxed text-cream/90"',
    );
  });

  it("/daily Save to journal button has clear disabled state and hover feedback", () => {
    const daily = src("src/app/daily/page.tsx");
    expect(daily).toContain(
      'className="min-h-11 rounded-xl border border-gold/40 px-4 py-3 text-sm font-bold text-goldbright transition hover:bg-gold/10 disabled:cursor-not-allowed disabled:opacity-45"',
    );
    expect(daily).not.toContain("disabled:opacity-100 disabled:saturate-50");
  });
});
