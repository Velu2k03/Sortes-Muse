import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { getSession, guestFreeUsed } from "@/lib/auth";
import { getReadingForUser, getUserById, hasUsedFreeReading, saveReadingWithSpend } from "@/lib/db";
import { isUuid } from "@/lib/ids";
import cardsData from "@/data/cards.json";
import { getCategory, SENSITIVE_KEYS } from "@/lib/intake";
import { validateSpreadDraw } from "@/lib/spread-intake";
import { computeSpreadFacts, type FactCard } from "@/lib/spread-facts";
import { generateChatStream } from "@/lib/ai";
import { sseEvent, sseResponse } from "@/lib/sse-server";
import { insufficientBalanceMessage, nothingSpent, preCheckOracleBalance } from "@/lib/credit-precheck";
import { readingCostForSpreadCards } from "@/lib/subscription-tiers";
import {
  structuredReadingWordBand,
  validateReadingText,
} from "@/lib/output-validation";
import { logGuestGeneration } from "@/lib/guestLogging";
import { checkRateLimit, clientIp, ipLimitKey, isRateLimited, rateLimitExceeded, recordRateLimit, RATE_LIMITS } from "@/lib/rateLimit";
import {
  appendClosings,
  detectSupportTier,
  FINANCES_CLOSE,
  HEALTH_CLOSE,
  mentionsHealth,
  supportPanel,
} from "@/lib/safety";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Fluid compute is ON (confirmed 2026-11-10): 300 s default AND maximum on
// Hobby (800 s on Pro). The 170 s AI retry budget (AI_RETRY_TOTAL_TIMEOUT_MS)
// leaves 130 s for the pre-check, the DB transaction, and the response,
// inside the 300 s ceiling. Must be a literal.
export const maxDuration = 300;

// M0.2 health guardrail parity: the chart route already appends this
// server-side when missing; the tarot route now does the same, so the
// closing sentence does not depend on the model obeying the prompt.
// Batch 1 (S2, S3): HEALTH_CLOSE and FINANCES_CLOSE live in
// src/lib/safety.ts, shared with the follow-up route.

interface ApiCard {
  cardId: string;
  reversed: boolean;
  position: string;
  name: string;
}

interface Intake {
  category: string;
  categoryName: string;
  firstName: string;
  answers: Record<string, string>;
  /** Batch 3b: the story is OPTIONAL (the question is the only
      required field). A missing story is treated as "none provided"
      in the prompt, never a 400. */
  story?: string;
  question: string;
  additionalQuestions?: string[];
  firstImpression?: string;
}

const TAGALOG_MARKERS =
  /\b(ako|ikaw|siya|kami|tayo|sila|kayo|ang|ng|mga|hindi|oo|opo|salamat|kasi|pero|ano|saan|kailan|bakit|paano|naman|lang|rin|din|dito|diyan|doon|gusto|ayaw|mahal|puso|buhay|araw|gabi|tulong|tanong|sagot)\b/i;

function detectTaglish(text: string): boolean {
  return TAGALOG_MARKERS.test(text);
}

type DeckCard = {
  id: string;
  name: string;
  arcana: "major" | "minor";
  suit: string | null;
  number: number;
  keywords: { upright: string[]; reversed: string[] };
  meaning: { upright: string; reversed: string };
};

function cardById(id: string): DeckCard | undefined {
  return (cardsData as DeckCard[]).find((c) => c.id === id);
}

// M1.1 output validation, Phase E: a reading must be substantive
// and grounded in the actual draw and question. The shared validator
// (src/lib/output-validation.ts) requires the prompted word band
// (350-550, accepted 300-600 with a documented tolerance), at least
// half the card names, a content word from the question, the one
// reflection question, and the one practical step. Invalid text is
// discarded and the next model is tried; if no model validates, the
// route fails honestly with no spend (the M0.1 fallback path).
// Exported so the swap test can call it directly.
export function validateReading(
  text: string,
  cards: ApiCard[],
  question: string
): boolean {
  return validateReadingText(text, { cards, question });
}

function buildReadingHeaderTitle(categoryKey: string, categoryName: string, firstName: string, answers: Record<string, string>): string {
  const cleanFirst = firstName.trim() || "friend";
  if (categoryKey === "love") {
    const partner = typeof answers.partnerName === "string" ? answers.partnerName.trim() : "";
    const nick = typeof answers.nickname === "string" ? answers.nickname.trim() : "";
    if (partner) {
      const partnerWithNick = nick ? `${partner} (${nick})` : partner;
      return `${categoryName} · ${cleanFirst} & ${partnerWithNick}`;
    }
  }
  return `${categoryName} · ${cleanFirst}`;
}

function buildSystemPrompt(
  firstName: string,
  taglish: boolean,
  isHealth: boolean,
  isFinances = false,
  wordBand = { promptedMin: 240, promptedMax: 450 },
  questionCount = 1,
): string {
  const language = taglish
    ? "The seeker wrote in Tagalog/Taglish. Write the entire reading in warm, natural Tagalog/Taglish (including restating any English question into natural Taglish so the whole reading flows in one voice)."
    : "Write the entire reading in clear, warm, natural English.";
  const healthGuard = isHealth
    ? `HEALTH GUARDRAIL: This is general wellness reflection ONLY. Never diagnose any condition, never name a disease or disorder, never predict medical outcomes, never suggest medication or dosage. Always close with this exact sentence: "${HEALTH_CLOSE}"`
    : "";
  const financesGuard = isFinances
    ? `FINANCES GUARDRAIL: This is general reflection about money and resources ONLY. Never recommend specific investments, securities, insurance products, or tax strategies. Never predict market outcomes. Always close with this exact sentence: "${FINANCES_CLOSE}"`
    : "";
  return `You are Sortes, a grounded, perceptive tarot reader writing a personal reading for ${firstName}.

Rules you must always follow:
- Open directly with the question and people involved (open with the question itself, not a greeting like 'Hello, friend').
- Format the reading in this exact structure:
  1. First line: a Markdown H2 title using the exact Reading Header provided in the user prompt (use '·' as the separator, never an em dash).
  2. For each question (1 to ${questionCount}), write one section in this exact shape:
     ### <N>. Question: <restate the question naturally in second-person>
     **Cards:** <exact card names for this question joined with " + ">

     <1 to 2 paragraphs connecting each card directly to the real people, nicknames, and situation they shared.>

     **Overall Message:** <2 to 4 direct, compassionate sentences answering that question plainly, naming one concrete boundary or step they can act on.>
- Anti-slop writing rules:
  - Never use the em dash character in any sentence; use commas, periods, colons, parentheses, or '·'.
  - Never use emojis or decorative symbols.
  - Never open card paragraphs with dictionary definitions like "Card X symbolizes", "Card X represents", or "Ang X ay sumisimbolo sa". Lead with what is happening in ${firstName}'s situation and weave the card into it, varying how each section starts.
  - Never start every Overall Message with the same phrase (do not repeat "May posibilidad" or "There is a possibility" across blocks).
  - Never use AI clichés (journey, tapestry, delve, testament, beacon, landscape, "it's not just X, it's Y").
- Frame insights as honest perspective and personal agency, never guaranteed fate. Never invent facts beyond what they shared.
- Total length across the whole reading: ${wordBand.promptedMin}-${wordBand.promptedMax} words. Name every drawn card at least once.
- ${language}
${healthGuard}
${financesGuard}`.trimEnd();
}

function buildUserPrompt(
  cards: ApiCard[],
  intake: Intake,
  spreadLabel: string,
  factsSummary: string,
  allQuestions: string[] = [intake.question],
  headerTitle?: string,
): string {
  const cardLines = cards
    .map((c) => {
      const data = cardById(c.cardId);
      const orientation = c.reversed ? "reversed" : "upright";
      const keywords = data
        ? (c.reversed ? data.keywords.reversed : data.keywords.upright).join(", ")
        : "";
      const meaning = data
        ? c.reversed
          ? data.meaning.reversed
          : data.meaning.upright
        : "";
      return `- Position "${c.position}": ${c.name} (${orientation}). Keywords: ${keywords}. Traditional meaning: ${meaning}`;
    })
    .join("\n");

  // Intake fields restoration (Velu, 2026-11-17): the prompt shows
  // the field labels ("Their first name: Alex") instead of the raw
  // keys ("partnerName: Alex"). Non-string values are skipped: one
  // would crash the route with a 500 today.
  const categoryFields = (() => {
    try {
      return getCategory(intake.category).fields;
    } catch {
      return [];
    }
  })();
  const extraLabels: Record<string, string> = {
    yourZodiac: "Your sun sign",
    partnerZodiac: "Their sun sign",
  };
  const labelFor = (key: string) =>
    extraLabels[key] ??
    categoryFields.find((field) => field.key === key)?.label.replace(/ \(optional\)$/, "") ??
    key;
  const safeAnswers = Object.entries(intake.answers)
    .filter(([k, v]) => typeof v === "string" && !SENSITIVE_KEYS.includes(k) && v.trim())
    .map(([k, v]) => `${labelFor(k)}: ${(v as string).trim()}`)
    .join("\n");

  const questionPairings = allQuestions
    .map((q, idx) => {
      const prefix = `question ${idx + 1} `;
      const paired = cards.filter((c) => c.position.toLowerCase().startsWith(prefix));
      const assigned = paired.length > 0 ? paired : allQuestions.length === 1 ? cards : cards.slice(idx * 2, idx * 2 + 2);
      const names = assigned.map((c) => `${c.name}${c.reversed ? " (reversed)" : ""}`).join(" + ");
      return `${idx + 1}. Question: ${q}\n   Assigned cards: ${names}`;
    })
    .join("\n");

  const impression = (intake.firstImpression ?? "").trim().slice(0, 100);
  const resolvedHeader =
    headerTitle ?? buildReadingHeaderTitle(intake.category, intake.categoryName, intake.firstName, intake.answers);
  return `Reading Header: ${resolvedHeader}
Area of life: ${intake.categoryName}
Seeker's first name: ${intake.firstName}

Their details:
${safeAnswers || "(none provided)"}

Their story in their own words:
${intake.story?.trim() || "(none provided)"}
${impression ? `\nSeeker's first impression, in their own word: ${impression}\n` : ""}
Spread: ${spreadLabel}

Questions and assigned cards (answer each in order):
${questionPairings}

Spread context from the draw:
${factsSummary}

Card reference meanings:
${cardLines}

Write the structured reading now.`;
}

export async function POST(req: NextRequest) {
  // Phase 6: shared limiter (was a per-route map: 20/hr/IP).
  if (!(await checkRateLimit(ipLimitKey("generate", clientIp(req)), RATE_LIMITS.aiGenerateIp)).allowed) {
    return rateLimitExceeded();
  }

  let body: {
    cards?: ApiCard[];
    intake?: Intake;
    spreadSlug?: string;
    /** Question as first written, kept on the saved reading. */
    originalQuestion?: string;
    /** Client-minted attempt id; a retry with the same id replays, never re-spends. */
    readingId?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { cards, intake } = body;
  if (body.readingId !== undefined && !isUuid(body.readingId)) {
    return NextResponse.json({ error: "readingId must be a UUID." }, { status: 400 });
  }
  // Batch 3b (CodeRabbit review): the story is optional, so only
  // cards and the question are required. A missing story used to
  // 400 here, which broke the advertised question-only flow.
  if (!cards?.length || !intake?.question) {
    return NextResponse.json(
      { error: "Missing cards or question." },
      { status: 400 }
    );
  }
  // Phase 2, 2.4: length caps, enforced server-side. Over-long input
  // is rejected with a clear message instead of silently truncated
  // or passed to the model unbounded.
  if (intake.story !== undefined && (typeof intake.story !== "string" || intake.story.length > 2000)) {
    return NextResponse.json(
      { error: "Story must be 2000 characters or fewer." },
      { status: 400 }
    );
  }
  if (typeof intake.question !== "string" || intake.question.length > 300) {
    return NextResponse.json(
      { error: "Question must be 300 characters or fewer." },
      { status: 400 }
    );
  }
  if (cards.length > 20) {
    return NextResponse.json(
      { error: "Too many cards in one reading (maximum 20)." },
      { status: 400 }
    );
  }
  if (
    intake.answers &&
    typeof intake.answers === "object" &&
    Object.values(intake.answers).some(
      (v) => typeof v === "string" && v.length > 1000
    )
  ) {
    return NextResponse.json(
      { error: "Each answer must be 1000 characters or fewer." },
      { status: 400 }
    );
  }

  // Batch 1 (S1): deterministic crisis check on everything the seeker
  // wrote, BEFORE the session, the free-reading checks (including the
  // guest-free-used 401), the model call, and any spend. Tier A gets
  // the support panel only: no model call, no reading row, no credit,
  // no free-reading use. Tier B continues to a normal reading with the
  // panel sent first. Answers are included: the "struggle" textarea
  // is free text too.
  const answerTexts =
    intake.answers && typeof intake.answers === "object"
      ? Object.values(intake.answers).filter((v): v is string => typeof v === "string")
      : [];
  const rawExtraTexts = Array.isArray(intake.additionalQuestions)
    ? intake.additionalQuestions.filter((q): q is string => typeof q === "string")
    : [];
  const seekerTexts = [
    intake.question,
    ...rawExtraTexts,
    typeof intake.story === "string" ? intake.story : "",
    typeof body.originalQuestion === "string" ? body.originalQuestion : "",
    typeof intake.firstImpression === "string" ? intake.firstImpression : "",
    ...answerTexts,
  ];
  const supportTier = detectSupportTier(...seekerTexts);
  if (supportTier === "A") {
    const panel = supportPanel("A");
    return sseResponse(async (send) => {
      send(sseEvent("support", panel));
      send(
        sseEvent("done", {
          supportOnly: true,
          supportTier: "A",
          support: panel,
          free: false,
        })
      );
    });
  }

  const spreadCheck = validateSpreadDraw(
    body.spreadSlug,
    cards,
    intake.category,
    intake.additionalQuestions,
  );
  if (!spreadCheck.ok) {
    return NextResponse.json({ error: spreadCheck.error }, { status: 400 });
  }
  const { spread, category: validCategory, additionalQuestions: validAdditionalQuestions } = spreadCheck;
  const allQuestions = [intake.question.trim(), ...validAdditionalQuestions];

  const firstName = (intake.firstName || "friend").slice(0, 40);
  const apiKey = process.env.OPENROUTER_API_KEY;

  // M0.1 credit authority: the session is read here, but nothing is
  // spent until a real model has generated text (see below). Guests
  // (no session) keep the client-side localStorage wallet; the money
  // boundary is sign-in, because guests have no server account to charge.
  const session = await getSession();

  // Phase 2, 2.1: the first Quick Insight is free. Signed-in users: the
  // server record is authoritative and is marked only after a real
  // generation. Guests: a signed HttpOnly cookie (set after a real
  // generation) records the used free reading; nothing from the body is
  // trusted. Every other guest request has no server account to charge,
  // so it is refused before any model call.
  const isQuickInsight = spread.slug === "quick-insight";
  const serverFree =
    session && isQuickInsight
      ? !(await hasUsedFreeReading(session.userId))
      : false;
  const guestFree = !session && isQuickInsight;
  if (guestFree && (await guestFreeUsed())) {
    return NextResponse.json(
      { error: "Your free Quick Insight is used. Sign in to continue." },
      { status: 401 }
    );
  }
  // Batch D (A1) / Point 4: the cookie above is client-held, so a caller that
  // never sends it looks like a first-time guest every time. Cap guest free
  // readings per IP per day. CHECK here, RECORD only after a successful
  // generation (below), so failed generations never use up a slot. The
  // small race (a few extra requests slip past the cap) is accepted.
  const guestIpKey = ipLimitKey("guest-free", clientIp(req));
  if (guestFree && (await isRateLimited(guestIpKey, RATE_LIMITS.guestFreeIp))) {
    return NextResponse.json(
      { error: "Your free Quick Insight is used. Sign in to continue." },
      { status: 401 }
    );
  }
  if (!session && !isQuickInsight) {
    return NextResponse.json(
      { error: "Sign in to get this reading." },
      { status: 401 }
    );
  }

  // Point 1: replay. If this attempt id was already saved for this user
  // (the first response was lost), return it with no model call and no spend.
  // Batch 2b: the replay is an SSE stream too (one `text` event with the
  // full saved interpretation, then `done`), so the client always reads
  // the same shape whether the reading was just generated or replayed.
  if (session && body.readingId) {
    const prior = (await getReadingForUser(session.userId, body.readingId)) as
      | { interpretation: string; model?: string; free?: boolean; supportTier?: string }
      | null;
    if (prior) {
      const user = await getUserById(session.userId);
      return sseResponse(async (send) => {
        send(sseEvent("text", { delta: prior.interpretation }));
        send(
          sseEvent("done", {
            interpretation: prior.interpretation,
            model: prior.model,
            fallback: false,
            free: !!prior.free,
            credits: user?.credits ?? 0,
            reading: prior,
            replayed: true,
            ...(prior.supportTier === "B" ? { supportTier: "B", support: supportPanel("B") } : {}),
          })
        );
      });
    }
  }

  // No key configured: fail honestly instead of serving static text as
  // a reading. No credit is spent on this path.
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          `AI generation is not configured on this server right now. ${nothingSpent()} Please try again later.`,
        fallback: true,
      },
      { status: 503 }
    );
  }

  const taglish = detectTaglish(
    `${intake.story ?? ""} ${allQuestions.join(" ")} ${answerTexts.join(" ")}`
  );
  // S2: the health closing also follows the CONTENT (question, story,
  // answers), not only the category. S3: finances gets its closing.
  const isHealth =
    intake.category === "health" ||
    mentionsHealth(...allQuestions, intake.story, body.originalQuestion, ...answerTexts);
  const isFinances = intake.category === "finances";

  // M1.1: computed spread facts ground the interpretation in the draw.
  // Unknown card ids are skipped for facts (validation still uses the
  // client-provided names); an unknown spread slug falls back to itself.
  const factCards: FactCard[] = cards
    .map((c) => {
      const d = cardById(c.cardId);
      if (!d) return null;
      return {
        cardId: c.cardId,
        name: d.name,
        reversed: c.reversed,
        position: c.position,
        arcana: d.arcana,
        suit: d.suit,
        number: d.number,
      };
    })
    .filter((c): c is FactCard => c !== null);
  const factsSummary = computeSpreadFacts(factCards).summary;
  const spreadLabel = `${spread.name} (${spread.slug})`;
  const readingCost = readingCostForSpreadCards(spread.cards);

  // Phase 6 (N5): check the balance BEFORE calling the model. A
  // signed-in user with 0 credits and no free use got a full model
  // call and only then a 402 — wasted quota on every attempt. The
  // spend after generation stays as the atomic enforcement; this is
  // the early, quota-saving check.
  // F11: shared helper (src/lib/credit-precheck.ts).
  const preCheck = await preCheckOracleBalance(session?.userId, !!session && !serverFree, "reading", readingCost);
  if (preCheck.denied) return preCheck.denied;

  // Batch 2b (SSE): after the pre-checks, the reading streams live.
  // The client reads `model` and `text` events as the model generates,
  // so the user sees the reading being written and the connection
  // stays alive (data flows) instead of dying silently at ~30 s
  // (Claude C3). The spend and save are unchanged: they happen only
  // after a real generation, in the same transaction, and the `done`
  // event carries the authoritative interpretation (not the accumulated
  // deltas). A failure after streaming started is an `error` event,
  // never a second HTTP response.
  const panelB = supportTier === "B" ? supportPanel("B") : null;
  return sseResponse(async (send) => {
    // S1 Tier B: the support panel goes out FIRST, so the client can
    // show it above the reading while the reading streams.
    if (panelB) send(sseEvent("support", panelB));
    // One shared client (src/lib/ai.ts): the :free chain, per-model
    // timeout, retry across models, and structured failure logging.
    // The grounding validator discards ungrounded text and tries the
    // next model instead of delivering generic filler as a personal
    // reading. A `model` event tells the client a new attempt started,
    // so it can reset its preview (the previous attempt's text is
    // discarded, not shown).
    const wordBand = structuredReadingWordBand(spread.slug, allQuestions.length, cards.length);
    const headerTitle = buildReadingHeaderTitle(
      validCategory.key,
      validCategory.name,
      firstName,
      intake.answers ?? {},
    );
    const generated = await generateChatStream(
      {
        apiKey: apiKey ?? "",
        system: buildSystemPrompt(firstName, taglish, isHealth, isFinances, wordBand, allQuestions.length),
        user: buildUserPrompt(
          cards,
          { ...intake, category: validCategory.key, categoryName: validCategory.name },
          spreadLabel,
          factsSummary,
          allQuestions,
          headerTitle,
        ),
        temperature: 0.8,
        maxTokens: allQuestions.length > 1 || spread.cards >= 8 ? 3200 : 1600,
        validate: (text) =>
          validateReadingText(text, {
            cards,
            question: intake.question,
            questions: allQuestions,
            spreadSlug: spread.slug,
          }),
        route: "reading/generate",
      },
      (event) => {
        if (event.type === "model") {
          send(sseEvent("model", { model: event.model, attempt: event.attempt }));
        } else if (event.type === "reset") {
          send(sseEvent("reset", {}));
        } else {
          send(sseEvent("text", { delta: event.delta }));
        }
      }
    );

    // Every model failed (slow, rate-limited, or erroring): fail honestly.
    // A paying user must never pay for static text, so no static fallback
    // is served here and no credit is spent on this path.
    if (!generated) {
      send(
        sseEvent("error", {
          error:
            `The reading could not be generated just now. ${nothingSpent()} Please try again in a moment.`,
          status: 503,
        })
      );
      return;
    }

    // Enforce the closing sentences server-side instead of trusting
    // the model to include them (health: category or content, S2;
    // finances: category, S3). N2: what is appended is also sent as a
    // final `text` delta, so the live preview shows the same text the
    // reading page will show.
    const closings = [
      ...(isHealth ? [HEALTH_CLOSE] : []),
      ...(isFinances ? [FINANCES_CLOSE] : []),
    ];
    const { text: finalText, appended } = appendClosings(generated.text, closings);
    if (appended) {
      send(sseEvent("text", { delta: appended }));
    }
    // S1 Tier B: carried on the saved reading and on `done`, so the
    // reading page shows the panel above the reading and hides sharing.
    const tierFields = panelB ? { supportTier: "B" as const } : {};
    const doneTier = panelB ? { supportTier: "B" as const, support: panelB } : {};

    // Spend only after a real generation, so a failed generation can never
    // cost a credit. Item 3: the spend (or the atomic first-free claim) and
    // the reading row are ONE transaction (saveReadingWithSpend), so closing
    // the tab can never lose a paid reading. If the free claim loses a race
    // the same transaction spends one Oracle instead (free: false); if the
    // balance cannot cover it nothing is written and the text is withheld.
    if (session) {
      const question = intake.question.trim();
      const original = typeof body.originalQuestion === "string" ? body.originalQuestion.trim().slice(0, 300) : "";
      const firstWord = (intake.firstImpression ?? "").trim().split(/\s+/)[0] ?? "";
      const reading = {
        id: body.readingId ?? randomUUID(),
        createdAt: new Date().toISOString(),
        spreadSlug: spread.slug,
        spreadName: `${spread.name} · ${validCategory.name}`,
        cards: cards.map((c, idx) => ({
          cardId: c.cardId,
          reversed: c.reversed,
          position: c.position,
          positionKey: spread.positions[idx]?.key ?? "",
        })),
        interpretation: finalText,
        aiGenerated: true,
        model: generated.model,
        category: validCategory.name,
        question,
        additionalQuestions:
          validAdditionalQuestions.length > 0 ? validAdditionalQuestions : undefined,
        originalQuestion: original && original !== question ? original : undefined,
        firstImpression: firstWord || undefined,
        firstName: intake.firstName,
        free: serverFree,
        ...tierFields,
      };
      const saved = await saveReadingWithSpend(session.userId, reading, serverFree, undefined, readingCost);
      if (saved.conflict) {
        send(
          sseEvent("error", {
            error: `That reading id is already in use. ${nothingSpent()}`,
            status: 409,
          })
        );
        return;
      }
      if (!saved.ok) {
        send(
          sseEvent("error", {
            error: insufficientBalanceMessage(readingCost, "reading"),
            status: 402,
          })
        );
        return;
      }
      if (saved.existing) {
        // Lost a race with a parallel attempt of the same id: serve the saved row.
        const prior = (await getReadingForUser(session.userId, reading.id)) as typeof reading | null;
        const user = await getUserById(session.userId);
        send(
          sseEvent("done", {
            interpretation: prior?.interpretation ?? finalText,
            model: prior?.model ?? generated.model,
            fallback: false,
            free: saved.free,
            credits: user?.credits ?? 0,
            reading: prior ?? { ...reading, free: saved.free },
            replayed: true,
            ...doneTier,
          })
        );
        return;
      }
      // Phase 6B: re-fetch AFTER the spend (the pre-check balance is stale).
      const user = await getUserById(session.userId);
      send(
        sseEvent("done", {
          interpretation: finalText,
          model: generated.model,
          fallback: false,
          free: saved.free,
          credits: user?.credits ?? 0,
          reading: { ...reading, free: saved.free },
          ...doneTier,
        })
      );
      return;
    }

    // Phase B (R6): guest generation is free by design (top of
    // funnel); the successful generation is logged so abuse is
    // visible per route in the log drain. The guest-free cookie is
    // NOT set here: this Response is already streaming, so its
    // headers are sent before the generation finishes. The client
    // calls POST /api/auth/guest-free-used after the `done` event,
    // so the cookie is still only set after a real generation.
    logGuestGeneration("reading/generate");
    if (guestFree) await recordRateLimit(guestIpKey, RATE_LIMITS.guestFreeIp);
    send(
      sseEvent("done", {
        interpretation: finalText,
        model: generated.model,
        fallback: false,
        free: true,
        ...doneTier,
      })
    );
  });
}
