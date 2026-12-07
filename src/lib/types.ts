export interface CardKeywords {
  upright: string[];
  reversed: string[];
}

export interface CardMeaning {
  upright: string;
  reversed: string;
}

export interface TarotCard {
  id: string;
  name: string;
  arcana: "major" | "minor";
  suit: "wands" | "cups" | "swords" | "pentacles" | null;
  number: number;
  keywords: CardKeywords;
  meaning: CardMeaning;
  image: string;
}

export interface SpreadPosition {
  key: string;
  label: string;
  hint: string;
}

export interface Spread {
  slug: string;
  name: string;
  cards: number;
  description: string;
  positions: SpreadPosition[];
  locked: boolean;
}

export interface DrawnCard {
  cardId: string;
  reversed: boolean;
  position: string;
  positionKey: string;
}

export interface Reading {
  id: string;
  createdAt: string;
  spreadSlug: string;
  spreadName: string;
  cards: DrawnCard[];
  interpretation: string | null;
  aiGenerated: boolean;
  // Phase E (item 8): a general free-text note on the reading,
  // editable, separate from the revisit note. The daily card's
  // evening return is stored here too (item 6).
  note?: string;
  // Phase E (item 2): the serving model that wrote the interpretation,
  // as returned by the API (for example "openrouter/free"). Older
  // readings saved before this field existed have none, and the UI
  // labels those "AI-generated" without a model name.
  model?: string;
  category?: string;
  question?: string;
  additionalQuestions?: string[];
  // M1.1: the question as first written, when the confirm-step rewrite
  // changed it; the first word the seeker gave for their reaction to
  // the drawn cards; and the one next step they chose after reading.
  originalQuestion?: string;
  firstImpression?: string;
  nextStep?: string;
  firstName?: string;
  free: boolean;
  // M2.1: follow-up thread on this reading (tarot only, cap 3).
  followUps?: FollowUp[];
  // M2.2: 7-day revisit note, saved on the reading itself.
  revisitNote?: string;
  revisitAt?: string;
  // Chart readings only: a positions-only summary, never birth data.
  chartSummary?: string;
  // Batch 1 (S1): "B" when the seeker's words showed hopelessness.
  // The reading page shows the support panel above the reading and
  // hides the story-card share. (Tier A never produces a reading.)
  supportTier?: "B";
}

// M2.1: one follow-up exchange within a reading thread.
export interface FollowUp {
  question: string;
  answer: string;
  createdAt: string;
  free: boolean;
  // Batch 1 (C2): client-minted attempt id, so a retry after a lost
  // response replays the saved answer instead of generating (and
  // spending) a duplicate. Stored on the follow-up by
  // appendFollowUpWithSpend.
  id?: string;
  // Batch 1 (S1): "B" when the follow-up showed hopelessness; the
  // thread shows the support panel above this answer.
  supportTier?: "B";
  // Phase 5 (5.3): the clarifier card drawn server-side for this
  // follow-up, from the cards not already in the reading's spread.
  clarifierCardId?: string;
}
