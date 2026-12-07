"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { readSse } from "@/lib/sse-client";
import type { SupportPanel as SupportPanelData, SupportTier } from "@/lib/safety";
import { getSpread } from "@/lib/tarot";
import { getCard } from "@/lib/cards";
import { suggestQuestionRewrite } from "@/lib/question-rewrite";
import type { DrawnCard, Reading } from "@/lib/types";
import { findCategory, getCategory, SENSITIVE_KEYS, type IntakePayload } from "@/lib/intake";
import {
  drawCardsForQuestions,
  spreadAllowsCategory,
  spreadIntakeConfig,
} from "@/lib/spread-intake";
import { deriveBirthContext } from "@/lib/zodiac";
import {
  makeReading,
  pendingAttemptId,
  clearPendingAttemptId,
  setCachedInterpretation,
  freeReadingUsed,
  markFreeReadingUsed,
  getIntakeDraft,
  saveIntakeDraft,
  clearIntakeDraft,
  takeHeroQuestion,
  peekHeroQuestion,
} from "@/lib/storage";
import { unconfirmedMessage, requireSavedReading } from "@/lib/generate-failure";
import { intakeGate } from "@/lib/intake-gate";
import { readingCostForSpreadCards } from "@/lib/subscription-tiers";

/** Client-side stop when the known balance cannot cover this spread. IntakeSteps matches its prefix. */
export const OUT_OF_CREDITS_MESSAGE = "You do not have enough credits for this reading. Please top up to continue.";
import { useAuth, deviceHeldSession } from "@/components/AuthProvider";
import { isFreeAvailableFor } from "@/lib/free-reading";
import { trackReadingStarted, trackReadingCompleted } from "@/components/Analytics";
import { showFailureToast, dismissFailureToast } from "@/lib/failure-toast";

const READING_FAILED = "Reading failed";

// Batch 1 (S1): "support" shows the support panel instead of a
// reading (Tier A: nothing generated, nothing spent).
export type Step = "category" | "form" | "confirm" | "impression" | "processing" | "support";

/**
 * F30 (2026-11-09): all IntakeFlow state and actions, moved verbatim
 * out of the component so IntakeFlow.tsx is a thin shell.
 */
export function useIntakeFlow(slug: string) {
  const router = useRouter();
  const spread = useMemo(() => getSpread(slug), [slug]);
  const config = useMemo(() => spreadIntakeConfig(spread.slug), [spread.slug]);
  const { credits, persistReading, user, loading: authLoading, refresh, freeReadingAvailable, authFailed, refreshFreeStatus } = useAuth();
  const [step, setStep] = useState<Step>(config.initialStep);
  const [categoryKey, setCategoryKey] = useState<string | null>(config.lockedCategory);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [story, setStory] = useState("");
  const [question, setQuestion] = useState("");
  const [additionalQuestions, setAdditionalQuestions] = useState<string[]>([]);
  // M1.1: the question as first written, snapshotted when leaving the
  // form step, so a confirm-step rewrite stays visible as a change.
  const [originalQuestion, setOriginalQuestion] = useState("");
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  // M1.1: cards are drawn at the confirm step and shown for a first
  // impression before any generation or spending happens.
  const [drawnCards, setDrawnCards] = useState<DrawnCard[] | null>(null);
  const [impression, setImpression] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [processingLine, setProcessingLine] = useState(0);
  const [processingComplete, setProcessingComplete] = useState(false);
  // Batch 2b (SSE): the interpretation as it streams in, shown live
  // on the wait screen. The ref accumulates every delta; the state
  // updates throttled (~150 ms) so the wait screen re-renders at most
  // ~7x/s instead of per token. Reset on every new attempt.
  const [streamedText, setStreamedText] = useState("");
  const [streamingModel, setStreamingModel] = useState<string | null>(null);
  const [wasReset, setWasReset] = useState(false);
  // Batch 1 (S1): the support panel the server sent (Tier A or B).
  const [support, setSupport] = useState<SupportPanelData | null>(null);
  const streamRef = useRef("");
  const lastFlushRef = useRef(0);
  const [busy, setBusy] = useState(false);
  // Phase D: generationFailed marks a genuine call failure (not a
  // balance or validation stop) and drives the persistent retry UI;
  // the Sonner toast fires once per failure from the catch below. Its
  // Retry runs the latest retryGeneration (a ref), like Try again.
  const [generationFailed, setGenerationFailed] = useState(false);
  const retryRef = useRef<() => void>(() => {});
  // Phase 2, 2.1: the first Quick Insight is free (FAQ rule). Read the
  // device flag on mount; it gates the credit checks below and is marked
  // only after a successful generation, never before, so a failed
  // attempt never burns the free reading.
  // Batch 1 (C1): the device flag is the GUEST record only. For a
  // signed-in user the server record (from /api/auth/me) decides, so a
  // user who already used their account free reading is never shown
  // "Cost: Free" and then charged 1 Oracle.
  const [usedFree, setUsedFree] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setUsedFree(freeReadingUsed()));
  }, []);
  // Re-check fix: the session flag is read in a mount effect, not
  // during render. The server renders without it, so reading it during
  // render would hydrate mismatched ("Free" on the server, "1 Oracle"
  // on the client).
  const [hadSession, setHadSession] = useState(false);
  useEffect(() => {
    queueMicrotask(() => setHadSession(deviceHeldSession()));
  }, []);
  // Re-check 3 (N2): while auth is still loading the state is
  // unknown, so the label fails closed. Without this, a signed-in
  // user with a valid cookie but no session key yet (every existing
  // user on first load after deploy) sees "Free" from the device
  // flag, and the intake gate lets them through without waiting.
  const isFreeAvailable =
    !authLoading &&
    isFreeAvailableFor({
      slug: spread.slug,
      signedIn: !!user,
      serverFree: freeReadingAvailable,
      deviceFree: !usedFree,
      hadSession,
      authFailed,
    });
  // Opus review (non-blocking 3) and re-check: the free status is
  // known when signed in and the server value arrived, or always for
  // guests (the device flag is their record). When it is unknown --
  // signed in with no server value, or not signed in with a prior
  // session or a failed /me -- the credit gates below do not block:
  // the server may grant the free reading, and answers 402 with a
  // clear message if not.
  const freeStatusKnown = user
    ? freeReadingAvailable !== null
    : !(hadSession || authFailed);
  // Batch 1 (C1, review finding 6): re-read the flag when the cost is
  // about to be shown or acted on, so a free reading used in another
  // tab or device does not leave this tab promising "Free" while the
  // server charges. refreshFreeStatus only updates the flag; a failure
  // keeps the last known value instead of signing the user out.
  useEffect(() => {
    if (step === "confirm" || step === "impression" || (config.skipsConfirm && step === "form")) {
      void refreshFreeStatus();
    }
  }, [step, config.skipsConfirm, refreshFreeStatus]);
  // Batch D (A3): generation needs sign-in unless this is a guest's free
  // Quick Insight. The gate shows BEFORE the category and story steps, so a
  // guest never writes a story they cannot submit. While the session is
  // still loading we wait (a signed-in seeker must not see the gate flash).
  // `signInNeeded` also turns on after a server 401 (a free use the server
  // already counted, or an expired session).
  const [serverSignInNeeded, setServerSignInNeeded] = useState(false);
  const gate = intakeGate({
    signedIn: !!user,
    isFreeAvailable,
    authLoading,
    serverSignInNeeded,
  });

  const category = categoryKey ? getCategory(categoryKey) : null;

  // Batch D (A3): keep the typed draft on this device so a seeker who leaves
  // to sign in (/account is a full navigation) comes back to it. Restored
  // once on mount, saved as they type, cleared after a successful generation.
  // Birth-sensitive answers are never stored.
  const [draftReady, setDraftReady] = useState(false);
  // Remodel: whether a hero question was pending at mount. A ref, so
  // a StrictMode double-run of the mount effect still skips the draft
  // restore after the question was consumed by the effect below.
  const heroQuestionSeenRef = useRef(false);
  useEffect(() => {
    queueMicrotask(() => {
      // Remodel (Velu, 2026-11-14): a question typed in the hero
      // question box is pending in sessionStorage. It is the freshest
      // intent, so the old draft is discarded, not merged: a new
      // question on top of an unrelated old story and category is a
      // mismatch. Only the Quick Insight intake reads it: the hero
      // only routes there.
      if (slug === "quick-insight" && peekHeroQuestion() !== null) {
        heroQuestionSeenRef.current = true;
        clearIntakeDraft();
      }
      const d = heroQuestionSeenRef.current
        ? null
        : getIntakeDraft(slug);
      const draftCat = d?.categoryKey ? findCategory(d.categoryKey) : null;
      if (d && draftCat && spreadAllowsCategory(slug, draftCat.key)) {
        setCategoryKey(draftCat.key);
        // Intake fields restoration: keep only answer keys that
        // belong to this category, so a stale key from another
        // category never gates or leaks into the form.
        const knownKeys = new Set(
          draftCat.fields.map((field) => field.key)
        );
        const safeDraftAnswers: Record<string, string> = {};
        for (const [k, v] of Object.entries(d.answers)) {
          if (knownKeys.has(k)) safeDraftAnswers[k] = v;
        }
        setAnswers(safeDraftAnswers);
        setStory(d.story);
        setQuestion(d.question);
        setAdditionalQuestions(
          (d.additionalQuestions ?? []).slice(0, spreadIntakeConfig(slug).maxAdditionalQuestions)
        );
        setStep("form");
      }
      setDraftReady(true);
    });
  }, [slug]);
  // Remodel: consume the hero question only once the intake is usable
  // (the sign-in gate is null), the device flags are known, AND a
  // category is selected. The flags (usedFree, hadSession) are read in
  // mount-effect microtasks, so on the first render a guest who
  // already used the free reading still looks free and the gate is
  // null; consuming then would lose the question when the gate flips
  // to "signin". draftReady is set after those microtasks, so the
  // gate is correct by the time this runs. If the gate is showing, the
  // seeker leaves to sign in and comes back; the question waits in
  // localStorage until then. The category wait matters too: the draft
  // save skips while categoryKey is null, so a question consumed on
  // the category step would live only in React state and be lost on a
  // refresh or a leave before a category is picked. Once a category
  // is set, the save effect persists the question (question is in its
  // deps), so a later refresh restores it with the draft.
  // The read runs in a microtask, like the draft restore above: the
  // repo lints synchronous setState in an effect body as an error.
  useEffect(() => {
    if (authLoading || gate !== null || !draftReady || categoryKey === null) return;
    queueMicrotask(() => {
      // Check the slug BEFORE the destructive read: another spread's
      // intake must not consume (and discard) the Quick Insight
      // question.
      if (slug !== "quick-insight") return;
      const heroQuestion = takeHeroQuestion();
      if (heroQuestion) setQuestion(heroQuestion);
    });
  }, [slug, authLoading, gate, draftReady, categoryKey]);
  useEffect(() => {
    if (!draftReady || !categoryKey) return;
    const safe: Record<string, string> = {};
    for (const [k, v] of Object.entries(answers)) if (!SENSITIVE_KEYS.includes(k)) safe[k] = v;
    saveIntakeDraft({ slug, categoryKey, answers: safe, story, question, additionalQuestions });
  }, [draftReady, slug, categoryKey, answers, story, question, additionalQuestions]);

  // Point 6: "Start over" wipes the draft and the form, back to step 1.
  const startOver = () => {
    clearIntakeDraft();
    clearPendingAttemptId(`intake:${slug}`);
    setAnswers({});
    setStory("");
    setQuestion("");
    setAdditionalQuestions([]);
    setError(null);
    if (config.lockedCategory) {
      setCategoryKey(config.lockedCategory);
      setStep("form");
    } else {
      setCategoryKey(null);
      setStep("category");
    }
  };

  // M1.1: rule-based rewrite suggestion for the confirm step. Editing
  // the question re-arms the suggestion; using it clears it (the
  // suggestion for an already-open question is null).
  const questionSuggestion = useMemo(
    () => suggestQuestionRewrite(question),
    [question]
  );

  const set = (key: string, value: string) =>
    setAnswers((a) => {
      const next = { ...a, [key]: value };
      if (key === "yourBirthday" && !a.yourAge?.trim()) {
        const birth = deriveBirthContext(value);
        if (birth) next.yourAge = String(birth.age);
      } else if (key === "partnerBirthday" && !a.partnerAge?.trim()) {
        const birth = deriveBirthContext(value);
        if (birth) next.partnerAge = String(birth.age);
      }
      return next;
    });

  const filledAdditionalQuestions = useMemo(
    () => additionalQuestions.map((q) => q.trim()).filter(Boolean),
    [additionalQuestions]
  );

  const addAdditionalQuestion = () => {
    setAdditionalQuestions((prev) =>
      prev.length < config.maxAdditionalQuestions ? [...prev, ""] : prev
    );
  };

  const updateAdditionalQuestion = (index: number, value: string) => {
    setAdditionalQuestions((prev) => prev.map((q, i) => (i === index ? value : q)));
  };

  const removeAdditionalQuestion = (index: number) => {
    setAdditionalQuestions((prev) => prev.filter((_, i) => i !== index));
  };

  const switchToDeepReading = () => {
    const safe: Record<string, string> = {};
    for (const [k, v] of Object.entries(answers)) {
      if (!SENSITIVE_KEYS.includes(k)) safe[k] = v;
    }
    saveIntakeDraft({
      slug: "deep-reading",
      categoryKey: categoryKey ?? "general",
      answers: safe,
      story,
      question,
      additionalQuestions,
    });
    router.push("/intake/deep-reading");
  };

  const firstName =
    answers.yourName?.trim() ||
    answers.firstName?.trim() ||
    "friend";

  // Intake fields restoration (Velu, 2026-11-17): the required
  // category fields gate the "Review my reading" button again.
  // Batch 3b had cut them to the question only. The story stays
  // optional, and nickname, ages and birthdays never block.
  // firstMissingField returns the first missing required field (or
  // "question") so the form can focus it, or null when all are
  // filled.
  const firstMissingField = (): string | null => {
    if (!category) return null;
    for (const field of category.fields) {
      if (field.required && !answers[field.key]?.trim()) return field.key;
    }
    if (!question.trim()) return "question";
    return null;
  };

  const formValid = () => {
    if (!category) return false;
    return firstMissingField() === null;
  };

  // M1.1: drawing is free and separate from generation. The confirm
  // step draws the cards and shows them for a first impression; nothing
  // is spent until the seeker taps "Reveal my reading". Going back and
  // continuing again simply draws fresh cards.
  // Point 1 / item 4: one id per generation attempt, reused by retries AND by
  // a page reload (kept in localStorage, see pendingAttemptId) so a reading the
  // server already saved is replayed, never re-spent. It is tied to the story,
  // question and category, not to the drawn cards: re-drawing after a failure
  // must not mint a second id for a reading that may already be paid for.
  const beginDraw = () => {
    if (!category) return;
    // Review pushback: while the balance is unknown (credits null) do
    // not block with "out of Oracles". The server enforces the spend
    // and answers 402 with a clear message.
    if (!isFreeAvailable && freeStatusKnown && credits !== null && credits < readingCostForSpreadCards(spread.cards)) {
      setError(OUT_OF_CREDITS_MESSAGE);
      return;
    }
    setError(null);
    setDrawnCards(drawCardsForQuestions(spread, filledAdditionalQuestions.length));
    setStep("impression");
  };

  const beginGeneration = async () => {
    if (!category || !drawnCards) return;
    // Guard against double-clicks: one tap, one credit.
    if (busy) return;
    // Review pushback: while the balance is unknown (credits null) do
    // not block with "out of Oracles". The server enforces the spend
    // and answers 402 with a clear message.
    if (!isFreeAvailable && freeStatusKnown && credits !== null && credits < readingCostForSpreadCards(spread.cards)) {
      setError(OUT_OF_CREDITS_MESSAGE);
      return;
    }
    setBusy(true);
    setProcessingLine(0);
    setProcessingComplete(false);
    // Batch 2b: a new attempt starts with an empty live preview.
    streamRef.current = "";
    lastFlushRef.current = 0;
    setStreamedText("");
    setStreamingModel(null);
    setWasReset(false);
    setSupport(null);
    // Phase D: a new attempt clears the previous failure UI, whatever
    // path this attempt ends on.
    setGenerationFailed(false);
    dismissFailureToast(READING_FAILED);
    // M0.1 credit authority: the client never spends. The route spends
    // server-side only after a real model generates text, so a failed
    // generation can never cost a credit and no refund is needed. A guest
    // can only reach this point for a free Quick Insight (the gate above
    // blocks every other guest path), which spends nothing.
    const signedIn = !!user;
    trackReadingStarted(`${spread.slug}-personalized`);
    setStep("processing");
    setError(null);

    // Batch 3.2 (#55-#58, #71): the wait stages are driven by real SSE
    // events, not a timer. There is no interval here anymore. Stage 0
    // is set above (request sent); the model event moves to 1, the
    // first text to 2, done to 3. A reset (server retry) goes back to
    // 1, because a new attempt started.

    // "Not spent" is only ever said by the server (its error body). A dropped
    // connection or client-side failure can happen after the server committed.
    let failMessage = signedIn
      ? unconfirmedMessage("reading", "your journal")
      : "The reading could not be generated just now. Please try again in a moment.";
    let was402 = false;
    try {
      const cards = drawnCards;
      // One word only: the first token of whatever was typed.
      const firstWord = impression.trim().split(/\s+/)[0] ?? "";

      // Convert optional birthdays locally to sun sign and age before stripping raw dates.
      const safeAnswers: Record<string, string> = {};
      for (const [k, v] of Object.entries(answers)) {
        if (!SENSITIVE_KEYS.includes(k)) safeAnswers[k] = v;
      }
      const yourBirth = deriveBirthContext(answers.yourBirthday);
      if (yourBirth) {
        safeAnswers.yourZodiac = yourBirth.sunSign;
        if (!safeAnswers.yourAge?.trim()) safeAnswers.yourAge = String(yourBirth.age);
      }
      const partnerBirth = deriveBirthContext(answers.partnerBirthday);
      if (partnerBirth) {
        safeAnswers.partnerZodiac = partnerBirth.sunSign;
        if (!safeAnswers.partnerAge?.trim()) safeAnswers.partnerAge = String(partnerBirth.age);
      }

      const payload: IntakePayload = {
        category: category.key,
        categoryName: category.name,
        firstName,
        answers: safeAnswers,
        story: story.trim(),
        question: question.trim(),
        additionalQuestions: filledAdditionalQuestions.length > 0 ? filledAdditionalQuestions : undefined,
        firstImpression: firstWord || undefined,
      };

      const intakeScope = `intake:${slug}`;
      // Codex review (PR #120, P2): the attempt identity must include
      // the non-sensitive answers. Without them, a seeker who goes
      // back, edits an answer, and retries after a lost response gets
      // the old reading replayed, because the ID still hashes only the
      // spread, category, story and question. Keys are sorted and
      // values trimmed so the hash does not depend on the order the
      // fields were filled in or on stray whitespace; an unchanged
      // input still replays instead of re-spending.
      const sortedAnswers = Object.keys(safeAnswers)
        .sort()
        .map((k) => [k, safeAnswers[k].trim()]);
      const attemptId = signedIn
        ? pendingAttemptId(intakeScope, JSON.stringify([slug, category.key, story.trim(), question.trim(), sortedAnswers, filledAdditionalQuestions]))
        : undefined;
      const res = await fetch("/api/reading/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          readingId: attemptId,
          spreadSlug: spread.slug,
          originalQuestion: originalQuestion || undefined,
          cards: cards.map((c) => ({
            cardId: c.cardId,
            reversed: c.reversed,
            position: c.position,
            positionKey: c.positionKey,
            name: getCard(c.cardId).name,
          })),
          intake: payload,
        }),
      });

      if (!res.ok) {
        // 402 means the server-side spend found no credit; surface the
        // server message so the user is told to top up, not to retry.
        if (res.status === 402 || res.status === 401) {
          was402 = true;
          if (res.status === 401) setServerSignInNeeded(true);
        }
        // Use the server's own message verbatim (503/402 bodies say "No Oracle was spent").
        const d = await res.json().catch(() => null);
        if (d?.error) failMessage = d.error;
        throw new Error(`Generation failed (${res.status})`);
      }

      // Batch 2b (SSE): the interpretation streams live. A `model`
      // event resets the preview (a new attempt discards the previous
      // attempt's text); `text` events grow it (throttled, so the wait
      // screen re-renders at most ~7x/s); `done` carries the
      // authoritative interpretation + the saved reading row; `error`
      // carries the server's message. If the stream ends without a
      // `done` event, the outcome is UNCONFIRMED: the server may have
      // saved already, so never say "No Oracle was spent" here. The
      // retry reuses the same attempt id and replays the saved reading
      // instead of re-spending (the failMessage above already says that).
      // One mutable object, not three `let`s: TypeScript narrows a
      // `let` that is only assigned inside a callback to `never`
      // (it cannot see the callback run). Property assignments on an
      // object are not narrowed that way.
      const stream: {
        data: {
          interpretation?: string;
          model?: string;
          free?: boolean;
          credits?: number;
          reading?: Reading;
          replayed?: boolean;
          supportOnly?: boolean;
          supportTier?: SupportTier;
          support?: SupportPanelData;
        } | null;
        error: { error?: string; status?: number } | null;
        sawDone: boolean;
      } = { data: null, error: null, sawDone: false };
      try {
        await readSse(res, (event) => {
          if (event.event === "support") {
            // S1: the panel arrives before any reading text (Tier B)
            // or instead of it (Tier A).
            const panel = event.data as SupportPanelData | null;
            if (panel && typeof panel === "object") setSupport(panel);
          } else if (event.event === "model") {
            streamRef.current = "";
            setStreamedText("");
            const m = (event.data as { model?: string } | null)?.model;
            setStreamingModel(typeof m === "string" ? m : null);
            // Batch 3.2: the server picked a model, so the reading
            // is being assembled from the drawn cards.
            setProcessingLine((line) => Math.max(line, 1));
          } else if (event.event === "reset") {
            // N1: the attempt that was streaming failed; clear its
            // text at once instead of showing a discarded reading
            // until the next model starts.
            streamRef.current = "";
            setStreamedText("");
            setWasReset(true);
            // Batch 3.2: a retry started, so the stage goes back to
            // the model step.
            setProcessingLine(1);
          } else if (event.event === "text") {
            const delta = (event.data as { delta?: string } | null)?.delta;
            if (typeof delta === "string" && delta.length > 0) {
              streamRef.current += delta;
              const now = Date.now();
              if (now - lastFlushRef.current >= 150) {
                lastFlushRef.current = now;
                setStreamedText(streamRef.current);
              }
              // Batch 3.2: the model is writing the story now.
              // Math.max keeps it idempotent across many text events.
              setProcessingLine((line) => Math.max(line, 2));
            }
          } else if (event.event === "done") {
            stream.sawDone = true;
            stream.data = event.data as typeof stream.data;
            // Batch 3.2: the interpretation arrived; the reading is
            // being saved.
            setProcessingLine(3);
          } else if (event.event === "error") {
            stream.error = event.data as { error?: string; status?: number };
          }
        });
      } catch {
        // The stream itself broke (a dropped connection). Fall through
        // to the unconfirmed path below; the retry replays if saved.
      }
      // Flush any text that arrived after the last throttled update.
      setStreamedText(streamRef.current);
      if (stream.error) {
        if (stream.error.status === 402 || stream.error.status === 401) {
          was402 = true;
          if (stream.error.status === 401) setServerSignInNeeded(true);
        }
        if (stream.error.error) failMessage = stream.error.error;
        throw new Error(`Generation failed (${stream.error.status ?? "stream"})`);
      }
      // S1 Tier A: the server generated nothing and spent nothing. Show
      // the support panel instead of a reading. The free reading is
      // NOT consumed and nothing is saved.
      if (stream.sawDone && stream.data?.supportOnly) {
        if (stream.data.support) setSupport(stream.data.support);
        setStep("support");
        setBusy(false);
        return;
      }
      if (!stream.sawDone || !stream.data?.interpretation) {
        // The stream ended without a `done` event: unconfirmed. The
        // server may have saved already; the retry (same attempt id)
        // replays it instead of re-spending.
        throw new Error("Generation stream ended without a result");
      }
      const interpretation: string = stream.data.interpretation;
      // The free reading is consumed only now, on a real generated
      // reading. The server marks its own record for signed-in users;
      // the device flag is the guest record. For a guest, the server
      // cookie is set by a separate call (Batch 2b): the streaming
      // response cannot set it.
      if (isFreeAvailable) {
        markFreeReadingUsed();
        setUsedFree(true);
        if (!signedIn) {
          void fetch("/api/auth/guest-free-used", { method: "POST" }).catch(() => {});
        }
      }

      // Signed-in: the server already saved this row with the spend, so its
      // row is required; a local copy under a new id would be a duplicate the
      // server cannot find. Guests get no server row and build one here.
      const reading: Reading = requireSavedReading(signedIn, stream.data.reading as Reading | undefined) ?? makeReading({
        spreadSlug: spread.slug,
        spreadName: `${spread.name} · ${category.name}`,
        cards,
        interpretation,
        aiGenerated: true,
        // Phase E (item 2): keep the serving model the API returned,
        // so the reading page can label it instead of discarding it.
        model: typeof stream.data.model === "string" && stream.data.model ? stream.data.model : undefined,
        category: category.name,
        question: question.trim(),
        additionalQuestions:
          filledAdditionalQuestions.length > 0 ? filledAdditionalQuestions : undefined,
        // M1.1: keep the first-written question when the confirm step
        // changed it, and the seeker's own first-impression word.
        originalQuestion:
          originalQuestion && originalQuestion !== question.trim()
            ? originalQuestion
            : undefined,
        firstImpression: firstWord || undefined,
        firstName,
        free: isFreeAvailable,
        ...(stream.data.supportTier === "B" ? { supportTier: "B" as const } : {}),
      });
      await persistReading(reading);
      setCachedInterpretation(reading.id, interpretation);
      clearIntakeDraft();
      clearPendingAttemptId(intakeScope);
      // Signed-in balance now comes from the server (the route spent
      // after generation); sync it so the header shows the new balance.
      if (signedIn) await refresh();
      trackReadingCompleted(`${spread.slug}-personalized`, true);
      setProcessingComplete(true);
      await new Promise((resolve) => window.setTimeout(resolve, 500));
      router.push(`/reading/${reading.id}`);
    } catch (err) {
      // Back to the impression step: the cards stay drawn, so the
      // seeker can retry without paying again or re-drawing.
      setStep("impression");
      setError(failMessage);
      // Phase D: only a genuine call failure gets the toast and the
      // persistent retry UI. A 402 is a balance stop, told to top up,
      // not to retry the same call.
      if (!was402) {
        setGenerationFailed(true);
        showFailureToast(READING_FAILED, () => retryRef.current());
      }
      setBusy(false);
      // SlideCommit needs the rejection to show its error state; the
      // error message above is already set, so this only signals it.
      throw err;
    }
  };

  // Phase D plain retry: the same generation call as SlideCommit. The
  // rethrow at the end of beginGeneration only signals SlideCommit, so
  // swallow it here; the failure is already surfaced via setError.
  const retryGeneration = () => {
    void beginGeneration().catch(() => {});
  };
  useEffect(() => {
    retryRef.current = retryGeneration;
  });
  // The toast outlives the page (one app-wide Toaster): leaving the
  // page drops it so its Retry cannot run against an unmounted page.
  useEffect(() => () => dismissFailureToast(READING_FAILED), []);

  return {
    spread, config, step, setStep, setCategoryKey, answers, setAnswers, story, setStory,
    question, setQuestion, additionalQuestions, filledAdditionalQuestions,
    addAdditionalQuestion, updateAdditionalQuestion, removeAdditionalQuestion, switchToDeepReading,
    setOriginalQuestion, suggestionDismissed,
    setSuggestionDismissed, drawnCards, impression, setImpression, error,
    processingLine, processingComplete, streamedText, streamingModel, wasReset, support, busy, generationFailed,
    isFreeAvailable, gate, credits, category, questionSuggestion, set, formValid, firstMissingField,
    beginDraw, beginGeneration, retryGeneration, startOver,
  };
}

export type IntakeState = ReturnType<typeof useIntakeFlow>;
