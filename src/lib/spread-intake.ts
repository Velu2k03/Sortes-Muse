import { CARDS } from "./cards";
import { findCategory, type IntakeCategory } from "./intake";
import { findSpread } from "./tarot";
import type { Spread } from "./types";

export type SpreadIntakeMode = "quick" | "locked" | "open";
export type SpreadStepDot = "category" | "form" | "confirm" | "processing";

export interface SpreadIntakeConfig {
  mode: SpreadIntakeMode;
  lockedCategory: string | null;
  skipsConfirm: boolean;
  initialStep: "category" | "form";
  stepOrder: SpreadStepDot[];
  stepLabels: string[];
}

const TOPIC_LOCKED_CATEGORY: Record<string, string> = {
  "love-insight": "love",
  "career-path": "career",
};

const KNOWN_CARD_IDS = new Set(CARDS.map((card) => card.id));

export function spreadIntakeConfig(slug: string): SpreadIntakeConfig {
  if (slug === "quick-insight") {
    return {
      mode: "quick",
      lockedCategory: "general",
      skipsConfirm: true,
      initialStep: "form",
      stepOrder: ["form", "processing"],
      stepLabels: ["Question", "Reading"],
    };
  }
  const lockedCategory = TOPIC_LOCKED_CATEGORY[slug] ?? null;
  if (lockedCategory) {
    return {
      mode: "locked",
      lockedCategory,
      skipsConfirm: false,
      initialStep: "form",
      stepOrder: ["form", "confirm", "processing"],
      stepLabels: ["Details", "Confirm", "Reading"],
    };
  }
  return {
    mode: "open",
    lockedCategory: null,
    skipsConfirm: false,
    initialStep: "category",
    stepOrder: ["category", "form", "confirm", "processing"],
    stepLabels: ["Area", "Story", "Confirm", "Reading"],
  };
}

export function spreadAllowsCategory(slug: string, categoryKey: string): boolean {
  if (!findSpread(slug) || !findCategory(categoryKey)) return false;
  const config = spreadIntakeConfig(slug);
  if (config.lockedCategory !== null) {
    return categoryKey === config.lockedCategory;
  }
  return true;
}

export function validateSpreadDraw(
  spreadSlug: unknown,
  cards: ReadonlyArray<{ cardId?: unknown; position?: unknown }>,
  categoryKey: unknown,
): { ok: true; spread: Spread; category: IntakeCategory } | { ok: false; error: string } {
  const spread = typeof spreadSlug === "string" ? findSpread(spreadSlug) : null;
  if (!spread) {
    return { ok: false, error: "Unknown or missing spreadSlug." };
  }
  if (cards.length !== spread.cards) {
    return {
      ok: false,
      error: `Spread "${spread.slug}" requires exactly ${spread.cards} ${spread.cards === 1 ? "card" : "cards"}.`,
    };
  }
  for (let i = 0; i < spread.positions.length; i++) {
    const drawn = cards[i];
    if (
      !drawn ||
      typeof drawn.cardId !== "string" ||
      !KNOWN_CARD_IDS.has(drawn.cardId) ||
      typeof drawn.position !== "string" ||
      drawn.position !== spread.positions[i].label
    ) {
      return { ok: false, error: "Drawn cards do not match spread positions." };
    }
  }
  const category = typeof categoryKey === "string" ? findCategory(categoryKey) : null;
  if (!category || !spreadAllowsCategory(spread.slug, category.key)) {
    return {
      ok: false,
      error: `Category "${String(categoryKey ?? "")}" is not valid for spread "${spread.slug}".`,
    };
  }
  return { ok: true, spread, category };
}
