import { CARDS } from "./cards";
import { findCategory, type IntakeCategory } from "./intake";
import { findSpread, shuffleDeck } from "./tarot";
import type { DrawnCard, Spread } from "./types";

export type SpreadIntakeMode = "quick" | "locked" | "open";
export type SpreadStepDot = "category" | "form" | "confirm" | "processing";

export interface SpreadIntakeConfig {
  mode: SpreadIntakeMode;
  lockedCategory: string | null;
  skipsConfirm: boolean;
  initialStep: "category" | "form";
  stepOrder: SpreadStepDot[];
  stepLabels: string[];
  maxAdditionalQuestions: number;
}

const TOPIC_LOCKED_CATEGORY: Record<string, string> = {
  "love-insight": "love",
  "career-path": "career",
};

const KNOWN_CARD_IDS = new Set(CARDS.map((card) => card.id));

export function maxAdditionalQuestionsForSpread(slug: string): number {
  if (slug === "quick-insight" || slug === "celtic-cross") return 0;
  if (slug === "deep-reading") return 3;
  return 1;
}

export function spreadIntakeConfig(slug: string): SpreadIntakeConfig {
  if (slug === "quick-insight") {
    return {
      mode: "quick",
      lockedCategory: "general",
      skipsConfirm: true,
      initialStep: "form",
      stepOrder: ["form", "processing"],
      stepLabels: ["Question", "Reading"],
      maxAdditionalQuestions: 0,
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
      maxAdditionalQuestions: maxAdditionalQuestionsForSpread(slug),
    };
  }
  return {
    mode: "open",
    lockedCategory: null,
    skipsConfirm: false,
    initialStep: "category",
    stepOrder: ["category", "form", "confirm", "processing"],
    stepLabels: ["Area", "Story", "Confirm", "Reading"],
    maxAdditionalQuestions: maxAdditionalQuestionsForSpread(slug),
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

export function normalizeAdditionalQuestions(
  raw: unknown,
): { ok: true; questions: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, questions: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: "additionalQuestions must be an array of strings." };
  }
  const questions: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return { ok: false, error: "additionalQuestions must contain strings only." };
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.length > 300) {
      return { ok: false, error: "Each additional question must be 300 characters or fewer." };
    }
    questions.push(trimmed);
  }
  return { ok: true, questions };
}

export function expectedPositionsForDraw(
  spread: Spread,
  additionalQuestionCount: number,
): Array<{ key: string; label: string }> {
  if (spread.slug === "deep-reading" || additionalQuestionCount > 0) {
    const totalQuestions = 1 + Math.max(0, additionalQuestionCount);
    const out: Array<{ key: string; label: string }> = [];
    for (let q = 1; q <= totalQuestions; q++) {
      out.push({ key: `q${q}-1`, label: `Question ${q} · Card 1` });
      out.push({ key: `q${q}-2`, label: `Question ${q} · Card 2` });
    }
    return out;
  }
  return spread.positions.map((pos) => ({ key: pos.key, label: pos.label }));
}

export function drawCardsForQuestions(
  spread: Spread,
  additionalQuestionCount: number,
  deck?: string[],
): DrawnCard[] {
  const ids = deck ?? shuffleDeck();
  const positions = expectedPositionsForDraw(spread, additionalQuestionCount);
  return positions.map((pos, i) => ({
    cardId: ids[i % ids.length],
    reversed: Math.random() < 0.2,
    position: pos.label,
    positionKey: pos.key,
  }));
}

export function validateSpreadDraw(
  spreadSlug: unknown,
  cards: ReadonlyArray<{ cardId?: unknown; position?: unknown }>,
  categoryKey: unknown,
  rawAdditionalQuestions?: unknown,
):
  | { ok: true; spread: Spread; category: IntakeCategory; additionalQuestions: string[] }
  | { ok: false; error: string } {
  const spread = typeof spreadSlug === "string" ? findSpread(spreadSlug) : null;
  if (!spread) {
    return { ok: false, error: "Unknown or missing spreadSlug." };
  }
  const normalized = normalizeAdditionalQuestions(rawAdditionalQuestions);
  if (!normalized.ok) {
    return normalized;
  }
  const config = spreadIntakeConfig(spread.slug);
  if (normalized.questions.length > config.maxAdditionalQuestions) {
    return {
      ok: false,
      error: `Spread "${spread.slug}" allows at most ${config.maxAdditionalQuestions} additional ${config.maxAdditionalQuestions === 1 ? "question" : "questions"}.`,
    };
  }
  const expectedPositions = expectedPositionsForDraw(spread, normalized.questions.length);
  if (cards.length !== expectedPositions.length) {
    return {
      ok: false,
      error: `Spread "${spread.slug}" requires exactly ${expectedPositions.length} ${expectedPositions.length === 1 ? "card" : "cards"}.`,
    };
  }
  for (let i = 0; i < expectedPositions.length; i++) {
    const drawn = cards[i];
    if (
      !drawn ||
      typeof drawn.cardId !== "string" ||
      !KNOWN_CARD_IDS.has(drawn.cardId) ||
      typeof drawn.position !== "string" ||
      drawn.position !== expectedPositions[i].label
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
  return {
    ok: true,
    spread,
    category,
    additionalQuestions: normalized.questions,
  };
}
