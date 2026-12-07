export interface IntakeField {
  key: string;
  label: string;
  type: "text" | "textarea" | "select" | "date";
  placeholder?: string;
  options?: string[];
  required?: boolean;
  hint?: string;
  group?: string;
  chips?: string[];
}

export interface IntakeCategory {
  key: string;
  name: string;
  tagline: string;
  fields: IntakeField[];
  // AF-046: example questions shown as tap-to-start chips on the
  // form step. Per category, so the Love form never shows a career
  // chip (the old hardcoded set did).
  examples: string[];
}

/**
 * General + five life-area intake definitions.
 * Quick Insight locks to "general"; topic spreads lock to their matching area;
 * open multi-card spreads offer all six.
 */
export const INTAKE_CATEGORIES: IntakeCategory[] = [
  {
    key: "general",
    name: "General",
    tagline: "Any question on your mind, in your own words.",
    fields: [
      { key: "yourName", label: "Your first name (optional)", type: "text", placeholder: "e.g. Maya" },
    ],
    examples: [
      "What should I focus on next?",
      "What am I not seeing clearly in this situation?",
      "What small step would help me move forward this week?",
    ],
  },
  {
    key: "love",
    name: "Love and Relationships",
    // UX audit Phase 2, F22: the old tagline restated the title
    // ("Relationships and connection"). The tagline must carry a fact
    // the title does not: what the reading asks about.
    tagline: "You, them, and where things stand.",
    fields: [
      { key: "yourName", label: "Your first name", type: "text", placeholder: "e.g. Maya", required: true, group: "About you" },
      { key: "yourAge", label: "Your age (optional)", type: "text", placeholder: "e.g. 28", group: "About you" },
      {
        key: "yourBirthday",
        label: "Your birthday (optional)",
        type: "date",
        hint: "Converted on your device to zodiac sign and age. Exact date is never sent or stored.",
        group: "About you",
      },
      { key: "partnerName", label: "Their first name", type: "text", placeholder: "e.g. Alex", required: true, group: "About the other person" },
      { key: "nickname", label: "Call sign or nickname (optional)", type: "text", placeholder: "How you fondly refer to them", group: "About the other person" },
      { key: "partnerAge", label: "Their age (optional)", type: "text", placeholder: "e.g. 30", group: "About the other person" },
      {
        key: "partnerBirthday",
        label: "Their birthday (optional)",
        type: "date",
        hint: "Converted on your device to zodiac sign and age. Exact date is never sent or stored.",
        group: "About the other person",
      },
      {
        key: "relationshipStatus", label: "Relationship status", type: "select", required: true,
        options: ["Single", "Dating", "In a relationship", "Engaged", "Married", "Separated", "Divorced", "It's complicated", "Other"],
        group: "About the other person",
      },
      {
        key: "situation",
        label: "Current situation",
        type: "textarea",
        required: true,
        placeholder: "Where do things stand between you right now?",
        group: "Current situation",
        chips: [
          "Distance",
          "Mixed signals",
          "Third-party concern",
          "On-off cycle",
          "Commitment issue",
          "No contact",
        ],
      },
    ],
    examples: [
      "What is blocking my relationship right now?",
      "What does my partner need from me that I am not seeing?",
      "Should I tell them how I really feel?",
    ],
  },
  {
    key: "career",
    name: "Career and Work",
    tagline: "Direction, purpose, and the next move.",
    fields: [
      {
        key: "status", label: "Current status", type: "select", required: true,
        options: ["Employed", "Self-employed", "Job seeking", "Student", "Career break", "Other"],
      },
      { key: "position", label: "Current position or field", type: "text", placeholder: "e.g. Junior designer", required: true },
      { key: "dreamGoal", label: "Dream goal", type: "text", placeholder: "Where do you want to be?", required: true },
      { key: "challenge", label: "The challenge", type: "textarea", required: true, placeholder: "What is standing in the way?" },
    ],
    examples: [
      "Should I take the new role or stay where I am?",
      "What is holding back my next step at work?",
      "Is it time to change direction?",
    ],
  },
  {
    key: "finances",
    name: "Finances and Money",
    // UX audit Phase 2, F22: "Clarity around resources and flow"
    // was mystical padding. Same rule as love: carry a fact.
    tagline: "Income, goals, and the struggle.",
    fields: [
      { key: "incomeSource", label: "Income source", type: "text", placeholder: "e.g. Salary, freelance, business", required: true },
      { key: "goal", label: "Financial goal", type: "text", placeholder: "What are you working toward?", required: true },
      { key: "struggle", label: "The struggle", type: "textarea", required: true, placeholder: "What feels hard about money right now?" },
      { key: "desiredOutcome", label: "Desired outcome", type: "text", placeholder: "What would good look like?", required: true },
    ],
    examples: [
      "What should I do about my debt?",
      "How can I make my money last the month?",
      "What is stopping me from saving?",
    ],
  },
  {
    key: "academics",
    name: "Academics and Studies",
    tagline: "Learning, exams, and the path ahead.",
    fields: [
      {
        key: "schoolLevel", label: "School level", type: "select", required: true,
        options: ["High school", "Undergraduate", "Graduate", "Vocational", "Self-study", "Other"],
      },
      { key: "course", label: "Course or field of study", type: "text", placeholder: "e.g. Biology, Computer Science", required: true },
      { key: "challenges", label: "Challenges", type: "textarea", required: true, placeholder: "What is difficult about your studies right now?" },
    ],
    examples: [
      "How do I get through my exams?",
      "What should I focus on in my studies?",
      "Is this course the right one for me?",
    ],
  },
  {
    key: "health",
    name: "Health and Wellness",
    tagline: "Body, mind, and habits.",
    fields: [
      { key: "concern", label: "Wellness concern", type: "text", placeholder: "e.g. Sleep, stress, energy", required: true },
      { key: "currentSituation", label: "Current situation", type: "textarea", required: true, placeholder: "How have you been feeling lately?" },
      { key: "desiredOutcome", label: "Desired outcome", type: "text", placeholder: "What would feeling well look like?", required: true },
    ],
    examples: [
      "What does my body need most right now?",
      "How can I sleep better?",
      "What is draining my energy?",
    ],
  },
];

export function findCategory(key: string | undefined): IntakeCategory | null {
  if (!key) return null;
  return INTAKE_CATEGORIES.find((c) => c.key === key) ?? null;
}

export function getCategory(key: string): IntakeCategory {
  const c = findCategory(key);
  if (!c) throw new Error(`Unknown intake category: ${key}`);
  return c;
}

export interface IntakePayload {
  category: string;
  categoryName: string;
  firstName: string;
  answers: Record<string, string>;
  story: string;
  question: string;
  additionalQuestions?: string[];
  // M1.1: the seeker's own one-word first reaction to the drawn cards,
  // sent to the prompt and saved on the reading. Optional.
  firstImpression?: string;
}

/** Keys that must never leave the device / never reach the AI model. */
export const SENSITIVE_KEYS = ["yourBirthday", "partnerBirthday"];
