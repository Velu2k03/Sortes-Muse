import { getCard } from "./cards";
import { FINANCES_CLOSE, HEALTH_CLOSE } from "./safety";
import type { DrawnCard } from "./types";

export interface ParsedQuestionSection {
  index: number;
  question: string;
  cardsLine: string;
  matchedCards: DrawnCard[];
  meaningMarkdown: string;
  overallMessage: string;
}

export interface ParsedStructuredReading {
  title: string | null;
  sections: ParsedQuestionSection[];
  closingNotes: string[];
}

function sanitizeEmDash(raw: string): string {
  return raw.replace(/\s*\u2014\s*/g, ", ");
}

function stripLeadingDecorations(raw: string): string {
  return raw
    .replace(/^#{1,6}\s*/, "")
    .replace(/^\*\*|\*\*$/g, "")
    .replace(/\s+[\u2014\u2013-]\s+/g, " · ")
    .trim();
}

const QUESTION_HEADING_RE =
  /^(?:#{1,6}\s*)?(?:\*\*)?(?:(\d+)\.\s*)?Question\s*:\s*(?:\*\*)?\s*(.+)$/i;
const CARDS_LINE_RE =
  /^(?:#{1,6}\s*)?(?:\*\*)?Cards?\s*:\s*(?:\*\*)?\s*(.+)$/i;
const OVERALL_LINE_RE =
  /^(?:#{1,6}\s*)?(?:\*\*)?Overall\s+Message\s*:\s*(?:\*\*)?\s*(.*)$/i;

function extractClosingNotes(rawText: string): { body: string; closingNotes: string[] } {
  let body = rawText.trim();
  const closingNotes: string[] = [];
  for (const close of [HEALTH_CLOSE, FINANCES_CLOSE]) {
    if (body.includes(close)) {
      closingNotes.push(close);
      body = body.split(close).join("").trim();
    }
  }
  return { body, closingNotes };
}

function matchCardsForSection(
  sectionIdx: number,
  totalSections: number,
  cardsLine: string,
  meaningMarkdown: string,
  allCards: DrawnCard[],
): DrawnCard[] {
  if (allCards.length === 0) return [];
  const byPositionPrefix = allCards.filter((d) =>
    d.position.toLowerCase().startsWith(`question ${sectionIdx + 1} `)
  );
  if (byPositionPrefix.length > 0) return byPositionPrefix;

  const haystack = `${cardsLine}\n${meaningMarkdown}`.toLowerCase();
  const byName = allCards.filter((d) => {
    try {
      return haystack.includes(getCard(d.cardId).name.toLowerCase());
    } catch {
      return false;
    }
  });
  if (byName.length > 0) return byName;

  if (totalSections === 1) return allCards;
  const pairStart = sectionIdx * 2;
  const pairSlice = allCards.slice(pairStart, pairStart + 2);
  return pairSlice.length > 0 ? pairSlice : [];
}

/**
 * Parses readings formatted in the Question -> Cards -> Meaning -> Overall Message
 * structure. Returns null for legacy freeform prose or chart interpretations so
 * callers fall back cleanly to ReadingText.
 */
export function parseStructuredReading(
  rawText: string,
  drawnCards: DrawnCard[] = [],
): ParsedStructuredReading | null {
  if (!rawText || !rawText.trim()) return null;
  const { body, closingNotes } = extractClosingNotes(rawText);
  const lines = body.split(/\r?\n/);

  let title: string | null = null;
  const rawSections: Array<{
    numberHint: number | null;
    question: string;
    bodyLines: string[];
  }> = [];

  let current: { numberHint: number | null; question: string; bodyLines: string[] } | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const cleanedForMatch = trimmed.replace(/^[^\p{L}\p{N}#*]+/u, "").trim();
    const qMatch = QUESTION_HEADING_RE.exec(cleanedForMatch);
    if (qMatch) {
      if (current) rawSections.push(current);
      const qText = qMatch[2].replace(/\*\*$/g, "").trim();
      current = {
        numberHint: qMatch[1] ? Number(qMatch[1]) : null,
        question: qText,
        bodyLines: [],
      };
      continue;
    }

    if (!current) {
      if (!trimmed || /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;
      if (!title && (trimmed.startsWith("#") || trimmed.startsWith("**") || trimmed.includes("·") || trimmed.includes("\u2014"))) {
        const cleanedTitle = stripLeadingDecorations(cleanedForMatch);
        if (cleanedTitle) title = cleanedTitle;
      }
      continue;
    }

    current.bodyLines.push(rawLine);
  }
  if (current) rawSections.push(current);

  if (rawSections.length === 0) return null;

  const sections: ParsedQuestionSection[] = [];
  for (let idx = 0; idx < rawSections.length; idx++) {
    const sec = rawSections[idx];
    let cardsLine = "";
    const meaningLines: string[] = [];
    const overallLines: string[] = [];
    let inOverall = false;

    for (const rawLine of sec.bodyLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        if (inOverall) overallLines.push("");
        else meaningLines.push("");
        continue;
      }
      const overallMatch = OVERALL_LINE_RE.exec(trimmed);
      if (overallMatch) {
        inOverall = true;
        const rest = overallMatch[1].replace(/^\*\*|\*\*$/g, "").trim();
        if (rest) overallLines.push(rest);
        continue;
      }
      if (!inOverall && !cardsLine) {
        const cardsMatch = CARDS_LINE_RE.exec(trimmed);
        if (cardsMatch) {
          cardsLine = cardsMatch[1].replace(/\*\*/g, "").trim();
          continue;
        }
      }
      if (inOverall) {
        overallLines.push(trimmed);
      } else {
        meaningLines.push(rawLine);
      }
    }

    const overallMessage = overallLines.join(" ").replace(/\s+/g, " ").trim();
    const meaningMarkdown = meaningLines.join("\n").trim();
    if (!overallMessage && !meaningMarkdown) return null;

    const matchedCards = matchCardsForSection(
      idx,
      rawSections.length,
      cardsLine,
      meaningMarkdown,
      drawnCards,
    );
    const resolvedCardsLine =
      cardsLine ||
      matchedCards
        .map((d) => {
          try {
            return `${getCard(d.cardId).name}${d.reversed ? " (reversed)" : ""}`;
          } catch {
            return d.cardId;
          }
        })
        .join(" + ");

    sections.push({
      index: sec.numberHint ?? idx + 1,
      question: sanitizeEmDash(sec.question),
      cardsLine: sanitizeEmDash(resolvedCardsLine),
      matchedCards,
      meaningMarkdown: sanitizeEmDash(meaningMarkdown),
      overallMessage: sanitizeEmDash(overallMessage),
    });
  }

  // Require at least one section with an explicit Overall Message or Cards line
  // so arbitrary prose with "Question:" never misparses as structured blocks.
  if (!sections.some((s) => s.overallMessage.length > 0 || s.cardsLine.length > 0)) {
    return null;
  }

  return { title, sections, closingNotes };
}
