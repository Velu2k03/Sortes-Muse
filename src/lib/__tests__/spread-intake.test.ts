import { describe, expect, it } from "vitest";
import { CARDS } from "@/lib/cards";
import { INTAKE_CATEGORIES } from "@/lib/intake";
import { SPREADS } from "@/lib/tarot";
import {
  spreadAllowsCategory,
  spreadIntakeConfig,
  validateSpreadDraw,
} from "@/lib/spread-intake";

function validCardsFor(slug: string) {
  const spread = SPREADS.find((s) => s.slug === slug)!;
  return spread.positions.map((pos, i) => ({
    cardId: CARDS[i].id,
    reversed: false,
    position: pos.label,
    positionKey: pos.key,
    name: CARDS[i].name,
  }));
}

describe("spreadIntakeConfig — three clean intake modes", () => {
  it("makes quick-insight a 2-step general flow skipping category and confirm", () => {
    expect(spreadIntakeConfig("quick-insight")).toEqual({
      mode: "quick",
      lockedCategory: "general",
      skipsConfirm: true,
      initialStep: "form",
      stepOrder: ["form", "processing"],
      stepLabels: ["Question", "Reading"],
      maxAdditionalQuestions: 0,
    });
  });

  it("locks love-insight and career-path to their matching category in 3 steps", () => {
    expect(spreadIntakeConfig("love-insight")).toEqual({
      mode: "locked",
      lockedCategory: "love",
      skipsConfirm: false,
      initialStep: "form",
      stepOrder: ["form", "confirm", "processing"],
      stepLabels: ["Details", "Confirm", "Reading"],
      maxAdditionalQuestions: 1,
    });
    expect(spreadIntakeConfig("career-path")).toEqual({
      mode: "locked",
      lockedCategory: "career",
      skipsConfirm: false,
      initialStep: "form",
      stepOrder: ["form", "confirm", "processing"],
      stepLabels: ["Details", "Confirm", "Reading"],
      maxAdditionalQuestions: 1,
    });
  });

  it("keeps past-present-future, weekly-outlook, deep-reading, and celtic-cross as 4-step open spreads", () => {
    for (const slug of ["past-present-future", "weekly-outlook"]) {
      expect(spreadIntakeConfig(slug)).toEqual({
        mode: "open",
        lockedCategory: null,
        skipsConfirm: false,
        initialStep: "category",
        stepOrder: ["category", "form", "confirm", "processing"],
        stepLabels: ["Area", "Story", "Confirm", "Reading"],
        maxAdditionalQuestions: 1,
      });
    }
    expect(spreadIntakeConfig("deep-reading").maxAdditionalQuestions).toBe(3);
    expect(spreadIntakeConfig("celtic-cross").maxAdditionalQuestions).toBe(0);
  });
});

describe("spreadAllowsCategory", () => {
  it("restricts quick-insight strictly to general", () => {
    expect(spreadAllowsCategory("quick-insight", "general")).toBe(true);
    for (const key of ["love", "career", "finances", "academics", "health"]) {
      expect(spreadAllowsCategory("quick-insight", key)).toBe(false);
    }
  });

  it("restricts love-insight to love and career-path to career", () => {
    expect(spreadAllowsCategory("love-insight", "love")).toBe(true);
    expect(spreadAllowsCategory("love-insight", "general")).toBe(false);
    expect(spreadAllowsCategory("love-insight", "finances")).toBe(false);

    expect(spreadAllowsCategory("career-path", "career")).toBe(true);
    expect(spreadAllowsCategory("career-path", "general")).toBe(false);
    expect(spreadAllowsCategory("career-path", "love")).toBe(false);
  });

  it("allows general plus all 5 life areas on open paid spreads", () => {
    expect(INTAKE_CATEGORIES.map((c) => c.key)).toEqual([
      "general",
      "love",
      "career",
      "finances",
      "academics",
      "health",
    ]);
    for (const slug of ["past-present-future", "weekly-outlook", "celtic-cross"]) {
      for (const c of INTAKE_CATEGORIES) {
        expect(spreadAllowsCategory(slug, c.key)).toBe(true);
      }
    }
  });
});

describe("validateSpreadDraw", () => {
  it("accepts exact card counts, positions, and allowed categories across all spreads", () => {
    expect(validateSpreadDraw("quick-insight", validCardsFor("quick-insight"), "general").ok).toBe(true);
    expect(validateSpreadDraw("love-insight", validCardsFor("love-insight"), "love").ok).toBe(true);
    expect(validateSpreadDraw("career-path", validCardsFor("career-path"), "career").ok).toBe(true);
    expect(validateSpreadDraw("past-present-future", validCardsFor("past-present-future"), "general").ok).toBe(true);
    expect(validateSpreadDraw("celtic-cross", validCardsFor("celtic-cross"), "finances").ok).toBe(true);
  });

  it("rejects missing or unknown spreadSlug", () => {
    expect(validateSpreadDraw(undefined, validCardsFor("quick-insight"), "general")).toEqual({
      ok: false,
      error: "Unknown or missing spreadSlug.",
    });
    expect(validateSpreadDraw("three-card", validCardsFor("past-present-future"), "general")).toEqual({
      ok: false,
      error: "Unknown or missing spreadSlug.",
    });
  });

  it("rejects card-count spoofing (e.g. 3 cards under quick-insight or 1 card under celtic-cross)", () => {
    const spoofQuick = validateSpreadDraw("quick-insight", validCardsFor("past-present-future"), "general");
    expect(spoofQuick.ok).toBe(false);
    if (!spoofQuick.ok) expect(spoofQuick.error).toContain("requires exactly 1 card");

    const spoofCross = validateSpreadDraw("celtic-cross", validCardsFor("quick-insight"), "general");
    expect(spoofCross.ok).toBe(false);
    if (!spoofCross.ok) expect(spoofCross.error).toContain("requires exactly 10 cards");
  });

  it("rejects mismatched position labels or unknown cardIds", () => {
    const wrongPos = [{ cardId: "major-00", position: "Present" }];
    expect(validateSpreadDraw("quick-insight", wrongPos, "general")).toEqual({
      ok: false,
      error: "Drawn cards do not match spread positions.",
    });

    const wrongCard = [{ cardId: "not-a-real-card", position: "Insight" }];
    expect(validateSpreadDraw("quick-insight", wrongCard, "general")).toEqual({
      ok: false,
      error: "Drawn cards do not match spread positions.",
    });
  });

  it("rejects disallowed categories for quick-insight and topic-locked spreads", () => {
    const paidAreaOnQuick = validateSpreadDraw("quick-insight", validCardsFor("quick-insight"), "love");
    expect(paidAreaOnQuick.ok).toBe(false);

    const wrongAreaOnLove = validateSpreadDraw("love-insight", validCardsFor("love-insight"), "finances");
    expect(wrongAreaOnLove.ok).toBe(false);
  });
});
