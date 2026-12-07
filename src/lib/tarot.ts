import { CARDS } from "./cards";
import type { DrawnCard, Spread } from "./types";

export const CARD_BACK = "/cards/card-back.jpg";

export const SPREADS: Spread[] = [
  {
    slug: "quick-insight",
    name: "Quick Insight",
    cards: 1,
    // UX audit Phase 2, F23/F24: the old description said one idea
    // three ways in three sentences. One sentence, one idea. The
    // free-ness is already in the price (Free), the spreads subhead,
    // and the free CTA button; it does not belong here.
    description: "One card for one question.",
    positions: [
      {
        key: "insight",
        label: "Insight",
        hint: "The heart of the matter right now",
      },
    ],
    locked: false,
  },
  {
    slug: "past-present-future",
    name: "Past, Present, Future",
    cards: 3,
    description:
      "Where you have been, where you stand, and where the path leads.",
    positions: [
      { key: "past", label: "Past", hint: "What shaped this moment" },
      { key: "present", label: "Present", hint: "Where you stand now" },
      { key: "future", label: "Future", hint: "Where the path may lead" },
    ],
    locked: true,
  },
  {
    slug: "love-insight",
    name: "Love Insight",
    cards: 3,
    description:
      "You, the other person, and what connects you.",
    positions: [
      { key: "you", label: "You", hint: "Where you stand in this" },
      { key: "them", label: "Them", hint: "Where the other person stands" },
      { key: "connection", label: "Connection", hint: "What connects you, or what needs attention" },
    ],
    locked: true,
  },
  {
    slug: "career-path",
    name: "Career Path",
    cards: 3,
    description:
      "Where you stand, what is in the way, and the next step.",
    positions: [
      { key: "current", label: "Current", hint: "Where your work stands now" },
      { key: "obstacle", label: "Obstacle", hint: "What is in the way" },
      { key: "next", label: "Next Step", hint: "The step to take next" },
    ],
    locked: true,
  },
  {
    slug: "weekly-outlook",
    name: "Weekly Outlook",
    cards: 3,
    description:
      "A focus, a challenge, and an opportunity.",
    positions: [
      { key: "focus", label: "Focus", hint: "What deserves your attention this week" },
      { key: "challenge", label: "Challenge", hint: "What may test you this week" },
      { key: "opportunity", label: "Opportunity", hint: "What is open to you this week" },
    ],
    locked: true,
  },
  {
    slug: "deep-reading",
    name: "Deep Reading",
    cards: 8,
    description:
      "Ask one main question plus up to three more, with two cards drawn per question.",
    positions: [
      { key: "q1-1", label: "Question 1 · Card 1", hint: "First angle on your main question" },
      { key: "q1-2", label: "Question 1 · Card 2", hint: "Second angle on your main question" },
      { key: "q2-1", label: "Question 2 · Card 1", hint: "First angle on additional question 1" },
      { key: "q2-2", label: "Question 2 · Card 2", hint: "Second angle on additional question 1" },
      { key: "q3-1", label: "Question 3 · Card 1", hint: "First angle on additional question 2" },
      { key: "q3-2", label: "Question 3 · Card 2", hint: "Second angle on additional question 2" },
      { key: "q4-1", label: "Question 4 · Card 1", hint: "First angle on additional question 3" },
      { key: "q4-2", label: "Question 4 · Card 2", hint: "Second angle on additional question 3" },
    ],
    locked: true,
  },
  {
    slug: "celtic-cross",
    name: "Celtic Cross",
    cards: 10,
    description:
      "The full landscape: forces, hopes, and outcome.",
    positions: [
      { key: "present", label: "Present", hint: "The heart of the matter" },
      { key: "challenge", label: "Challenge", hint: "What crosses you" },
      { key: "past", label: "Past", hint: "The foundation behind you" },
      { key: "future", label: "Future", hint: "What is approaching" },
      { key: "above", label: "Above", hint: "Your goal or best outcome" },
      { key: "below", label: "Below", hint: "What lies beneath, out of sight" },
      { key: "advice", label: "Advice", hint: "How to approach it" },
      { key: "external", label: "External", hint: "Outside influences" },
      { key: "hopes", label: "Hopes & Fears", hint: "What you hope for or dread" },
      { key: "outcome", label: "Outcome", hint: "Where this is heading" },
    ],
    locked: true,
  },
];

export function findSpread(slug: string | undefined): Spread | null {
  if (!slug) return null;
  return SPREADS.find((s) => s.slug === slug) ?? null;
}

export function getSpread(slug: string): Spread {
  const spread = findSpread(slug);
  if (!spread) throw new Error(`Unknown spread: ${slug}`);
  return spread;
}

export function shuffleDeck(): string[] {
  const ids = CARDS.map((c) => c.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids;
}

export function drawCards(spread: Spread, deck?: string[]): DrawnCard[] {
  const ids = deck ?? shuffleDeck();
  return spread.positions.map((pos, i) => ({
    cardId: ids[i % ids.length],
    reversed: Math.random() < 0.2,
    position: pos.label,
    positionKey: pos.key,
  }));
}

export function drawSingle(excludeIds: string[] = []): DrawnCard {
  const pool = CARDS.filter((c) => !excludeIds.includes(c.id));
  const card = pool[Math.floor(Math.random() * pool.length)];
  return {
    cardId: card.id,
    reversed: Math.random() < 0.2,
    position: "Daily Card",
    positionKey: "daily",
  };
}
