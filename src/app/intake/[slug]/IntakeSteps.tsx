"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import ReadingWait from "@/components/ReadingWait";
import ReadingText from "@/components/ReadingText";
import SupportPanel, { ReadingDisclaimer } from "@/components/SupportPanel";
import type { SupportPanel as SupportPanelData } from "@/lib/safety";
import TarotCard from "@/components/TarotCard";
import SlideCommit from "@/components/SlideCommit";
import { INTAKE_CATEGORIES, SENSITIVE_KEYS, getCategory } from "@/lib/intake";
import { expectedPositionsForDraw, type SpreadStepDot } from "@/lib/spread-intake";
import { BRAND } from "@/lib/brand";
import { peekHeroQuestion } from "@/lib/storage";
import type { DrawnCard } from "@/lib/types";
import { OUT_OF_CREDITS_MESSAGE, type IntakeState, type Step } from "./useIntakeFlow";
import { creditsLabel, readingCostForSpreadCards } from "@/lib/subscription-tiers";

/** A balance stop (client-side or the server 402) gets a "Get credits" link. */
function isBalanceStop(error: string): boolean {
  return error.startsWith(OUT_OF_CREDITS_MESSAGE) || error.startsWith("You need ");
}

type IntakeCategory = NonNullable<ReturnType<typeof getCategory>>;

// Batch 3a (Claude H1): on every step change the user stared at the
// footer, because nothing moved the page or the focus. Each step
// mounts fresh (AnimatePresence mode="wait"), so its mount effect is
// the right moment: scroll its heading to the top (below the sticky
// 64px header) and move focus to it. Reduced motion means an instant
// jump instead of a smooth scroll. The heading is not in the tab
// order (tabIndex -1) and shows no focus ring: the scroll itself
// shows sighted users the move, and screen-reader users get the
// heading announced.
//
// The scroll is conditional (see focusStepElement): on arrival the
// page is already at the top and the heading is in view, so
// scrolling would only hide the breadcrumbs; on a step change after
// the user scrolled down, the heading is off-screen and the scroll
// is the fix. Focus always moves, with preventScroll, so the
// screen-reader cursor lands on the new step.
export type FocusableStepElement = {
  scrollIntoView: (options: ScrollIntoViewOptions) => void;
  focus: (options: FocusOptions) => void;
  getBoundingClientRect: () => { top: number; bottom: number };
};

export function focusStepElement(el: FocusableStepElement, reduce: boolean, viewportHeight: number) {
  const rect = el.getBoundingClientRect();
  // 128px matches the scroll-mt-32 on the targets, so the "Step N
  // of 4" label above a heading also clears the sticky 64px header.
  // The heading sits 20px low at mount (enter animation), so a
  // measured top of 128 means a real top of at least 108.
  const visible = rect.top >= 128 && rect.bottom <= viewportHeight;
  if (!visible) {
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }
  el.focus({ preventScroll: true });
}

export function useStepFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  // useReducedMotion returns boolean | null; null means unknown,
  // which behaves like "not reduced". In this motion version the
  // value is frozen at first render, so reading it through a ref
  // keeps the mount effect from ever re-running.
  // UX audit Phase 2, F20: every heading this focuses carries
  // outline-none! (not outline-none). The global :focus-visible rule
  // in globals.css is unlayered, so it beats Tailwind's layered
  // outline-none and draws a gold box around the heading, which
  // reads as a text input. The trailing ! is load-bearing. The ring
  // is correct on interactive elements; a heading focused only so a
  // screen reader announces the step must not show one.
  const reduce = useReducedMotion() ?? false;
  const reduceRef = useRef(reduce);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    focusStepElement(el, reduceRef.current, window.innerHeight);
  }, []);
  return ref;
}

/**
 * Batch D (A3): shown instead of every step when a guest cannot generate
 * this reading (every spread except a free Quick Insight). It appears
 * before the story form, so nobody writes a story they cannot submit.
 */
export function SignInGate({ f }: { f: IntakeState }) {
  const { spread, credits } = f;
  const hasDeviceOracles = (credits ?? 0) > 0;
  return (
    <section aria-label="Sign in required" className="mt-8 rounded-3xl border border-gold/25 bg-panel/70 p-6 text-center">
      <p className="text-sm text-gold">Sign in to continue</p>
      <h1 className="mt-3 font-display text-3xl text-goldbright sm:text-4xl">
        {spread.name} needs an account
      </h1>
      <p className="mx-auto mt-3 max-w-md text-cream/80">
        Readings are saved to your account when they are written, so sign in
        first. Your first Quick Insight is the one reading you can take
        without signing in.
      </p>
      {hasDeviceOracles && (
        <p className="mx-auto mt-3 max-w-md text-sm text-cream/80">
          You have {credits} {credits === 1 ? "credit" : "credits"} on this device. Device
          credits can no longer be used for paid readings while signed out. When you
          sign in, they move to your account.
        </p>
      )}
      <Link href={`/account?returnTo=${encodeURIComponent(`/intake/${spread.slug}`)}`} className="btn-gold mt-6 inline-block rounded-xl px-8 py-3.5 font-bold">
        Sign in
      </Link>
      <p className="mt-3 text-xs text-mist">
        Anything you already typed here is kept on this device and waiting when you come back.
      </p>
    </section>
  );
}

/** Step 1: choose the area of life. */
export function CategoryStep({ f }: { f: IntakeState }) {
  const { setStep, setCategoryKey, setAnswers } = f;
  const headingRef = useStepFocus<HTMLHeadingElement>();
  // Remodel Phase 1 batch 2 (Sonnet nit 7): echo the pending hero
  // question on the category step, so the seeker sees what will be
  // asked. Peek, do not consume: the hook consumes it once a
  // category is picked (useIntakeFlow), and consuming here would
  // lose it on a refresh before a category is set. Quick Insight
  // only: the hero routes there, and no other intake consumes it.
  // Read in a microtask past the effect (repo pattern): the server
  // HTML has no echo, so the first client render must match it.
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  useEffect(() => {
    if (f.spread.slug !== "quick-insight") return;
    queueMicrotask(() => setPendingQuestion(peekHeroQuestion()));
  }, [f.spread.slug]);
  return (
    <>
      <p className="text-sm text-gold">
        Step 1 of 4
      </p>
      <h1 ref={headingRef} tabIndex={-1} className="mt-3 scroll-mt-32 font-display text-4xl text-goldbright outline-none! sm:text-5xl">
        What is on your mind?
      </h1>
      <p className="mt-3 max-w-md text-cream/75">
        Choose the area of life for this reading.
      </p>
      {pendingQuestion && (
        <p className="mt-4 max-w-md rounded-2xl border border-gold/25 bg-panel/60 p-4 text-sm text-cream/85">
          Your question: &ldquo;{pendingQuestion}&rdquo;
        </p>
      )}
      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        {INTAKE_CATEGORIES.map((c, i) => (
          <motion.button
            key={c.key}
            type="button"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.06 }}
            onClick={() => {
              setCategoryKey(c.key);
              setAnswers({});
              setStep("form");
            }}
            className={`rounded-2xl border border-gold/25 bg-panel/60 p-5 text-left transition hover:-translate-y-0.5 hover:border-gold/60${
              // UX audit Phase 2, F21: 5 cards in a 2-column grid
              // orphaned the last one alone on row 3. When the count
              // is odd, the last card spans both columns and centers
              // at half width; when even (6 categories), every row has 2.
              INTAKE_CATEGORIES.length % 2 === 1 && i === INTAKE_CATEGORIES.length - 1
                ? " sm:col-span-2 sm:mx-auto sm:w-1/2"
                : ""
            }`}
          >
            <p className="font-display text-xl text-cream">{c.name}</p>
            <p className="mt-1 text-sm italic text-mist">{c.tagline}</p>
          </motion.button>
        ))}
      </div>
    </>
  );
}

/** Step 2: the category's fields, the story (optional), and the question. Intake fields restored 2026-11-17 (Velu): Batch 3b had cut the category fields to the question only. */
export function FormStep({ f, category }: { f: IntakeState; category: IntakeCategory }) {
  const { setStep, answers, set, story, setStory, question, setQuestion, setOriginalQuestion, setSuggestionDismissed, firstMissingField, error, beginDraw } = f;
  const headingRef = useStepFocus<HTMLHeadingElement>();
  const isQuick = f.config.mode === "quick";
  const isLocked = f.config.mode === "locked";
  const formStepNumber = f.config.stepOrder.indexOf("form") + 1;
  const hasFirstNameField = category.fields.some((field) => field.key === "yourName");
  // Batch 3.1 (#45/#46): the question error is shown inline under the
  // field, and the field is focused, instead of disabling the button.
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const [questionError, setQuestionError] = useState(false);
  // Intake fields restoration: one inline error per missing required
  // field, same pattern as the question error. Refs so the submit
  // handler can focus the first missing field.
  const [fieldErrors, setFieldErrors] = useState<Record<string, boolean>>({});
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  return (
    <>
      <p className="text-left text-sm text-gold">
        Step {formStepNumber} of {f.config.stepOrder.length}
      </p>
      <h1 ref={headingRef} tabIndex={-1} className="mt-3 scroll-mt-32 text-left font-display text-4xl text-goldbright outline-none!">
        {isQuick ? f.spread.name : category.name}
      </h1>
      <p className="mt-3 max-w-md text-left text-sm text-cream/75">
        {isQuick ? (
          <>One card for one question. Your background goes to the AI for this reading only and is not stored.</>
        ) : (
          <>Tell us what&apos;s going on. Your story goes to the AI for this reading only and is not stored.</>
        )}{" "}
        {hasFirstNameField
          ? "Your question, first name, and category are saved to your journal."
          : "Your question and category are saved to your journal."}
      </p>

      {isQuick && (
        <div className="mt-4 rounded-2xl border border-gold/25 bg-panel/60 p-4 text-left text-sm">
          <p className="font-medium text-cream">
            {f.isFreeAvailable
              ? "Cost: Free · your first Quick Insight, no credits needed"
              : `Cost: ${creditsLabel(readingCostForSpreadCards(f.spread.cards))} · only charged when your reading is ready`}
          </p>
          <p className="mt-1 text-xs text-mist">
            Want a deeper 3-card Love or Career spread?{" "}
            <Link href="/spreads" className="font-semibold text-goldbright underline underline-offset-4">
              Browse spreads
            </Link>
          </p>
        </div>
      )}

      {category.key === "health" && (
        <div className="mt-6 rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm leading-relaxed text-cream/85">
          A gentle note: health readings are wellness reflection only.
          They never diagnose or predict medical outcomes and cannot
          replace a licensed professional.
        </div>
      )}

      <div className="mt-4 text-left">
        <button type="button" onClick={f.startOver} className="text-sm text-mist underline underline-offset-4 hover:text-cream">
          Start over
        </button>
        <p className="mt-1 text-xs text-mist">Clears what you typed from this device.</p>
      </div>

      <div className="mt-8 space-y-5">
        {/* Intake fields restoration (Velu, 2026-11-17): the picked
            category's fields, wired to answers. The inner variable is
            `field`, not `f`: the old code reused `f`, which already
            names the IntakeState prop here. Required fields carry the
            gold asterisk; optional ones say so in the label. Birthdays
            carry the "stays on your device" hint. */}
        {category.fields.map((field, fieldIndex) => {
          const prevGroup = fieldIndex > 0 ? category.fields[fieldIndex - 1]?.group : undefined;
          const showGroup = Boolean(field.group && field.group !== prevGroup);
          return (
          <div key={field.key}>
            {showGroup && (
              <h2
                className={`mb-4 font-display text-xl text-cream ${
                  fieldIndex > 0 ? "mt-3 border-t border-gold/20 pt-6" : ""
                }`}
              >
                {field.group}
              </h2>
            )}
            <label
              htmlFor={`intake-${field.key}`}
              className="mb-1.5 block text-sm font-medium text-cream"
            >
              {field.label}
              {field.required && <span className="text-gold"> *</span>}
            </label>
            {field.type === "textarea" ? (
              <textarea
                name={field.key}
                id={`intake-${field.key}`}
                ref={(el) => { fieldRefs.current[field.key] = el; }}
                value={answers[field.key] ?? ""}
                onChange={(e) => { set(field.key, e.target.value); setFieldErrors((prev) => ({ ...prev, [field.key]: false })); }}
                placeholder={field.placeholder}
                rows={3}
                maxLength={1000}
                aria-describedby={fieldErrors[field.key] ? `intake-${field.key}-error` : undefined}
                aria-invalid={!!fieldErrors[field.key]}
                className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base text-cream placeholder:text-mist focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
              />
            ) : field.type === "select" ? (
              <select
                name={field.key}
                id={`intake-${field.key}`}
                ref={(el) => { fieldRefs.current[field.key] = el; }}
                value={answers[field.key] ?? ""}
                onChange={(e) => { set(field.key, e.target.value); setFieldErrors((prev) => ({ ...prev, [field.key]: false })); }}
                aria-describedby={fieldErrors[field.key] ? `intake-${field.key}-error` : undefined}
                aria-invalid={!!fieldErrors[field.key]}
                className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base text-cream focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
              >
                <option value="">Choose…</option>
                {field.options?.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                name={field.key}
                id={`intake-${field.key}`}
                ref={(el) => { fieldRefs.current[field.key] = el; }}
                type={field.type}
                value={answers[field.key] ?? ""}
                onChange={(e) => { set(field.key, e.target.value); setFieldErrors((prev) => ({ ...prev, [field.key]: false })); }}
                placeholder={field.placeholder}
                maxLength={field.type === "text" ? 1000 : undefined}
                aria-describedby={fieldErrors[field.key] ? `intake-${field.key}-error` : undefined}
                aria-invalid={!!fieldErrors[field.key]}
                className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base text-cream placeholder:text-mist focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
              />
            )}
            {field.chips && field.chips.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {field.chips.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => {
                      const cur = (answers[field.key] ?? "").trim();
                      const already = cur.toLowerCase().includes(chip.toLowerCase());
                      if (already) return;
                      const nextVal = cur ? `${cur}, ${chip.toLowerCase()}` : chip;
                      set(field.key, nextVal);
                      setFieldErrors((prev) => ({ ...prev, [field.key]: false }));
                    }}
                    className="min-h-11 cursor-pointer rounded-full border border-gold/30 px-3 py-2 text-xs text-cream/90 hover:bg-gold/10"
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            )}
            {field.hint && <p className="mt-1 text-xs text-mist">{field.hint}</p>}
            {fieldErrors[field.key] && (
              <p id={`intake-${field.key}-error`} role="alert" className="mt-2 text-sm text-red-300">
                Please fill this in, then review your reading.
              </p>
            )}
          </div>
          );
        })}

        <div>
          <label htmlFor="intake-story" className="mb-1.5 block text-sm font-medium text-cream">
            Your story / background <span className="font-normal text-mist">(optional)</span>
          </label>
          <textarea
            name="story"
            id="intake-story"
            value={story}
            onChange={(e) => setStory(e.target.value)}
            placeholder="Share what is happening in your own words, as much or as little as you like…"
            rows={5}
            className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base text-cream placeholder:text-mist focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
          />
        </div>

        <div>
          <label htmlFor="intake-question" className="mb-1.5 block text-sm font-medium text-cream">
            The one exact question you want clarity on <span className="text-gold">*</span>
          </label>
          {/* Batch 3.1 (#39): the question is a two-row textarea with
              maxLength 300, matching the server limit, so a longer
              question is never silently cut off. */}
          <textarea
            name="question"
            id="intake-question"
            ref={questionRef}
            rows={2}
            maxLength={300}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              setQuestionError(false);
            }}
            placeholder={`e.g. ${category.examples[0]}`}
            aria-describedby={questionError ? "intake-question-error" : undefined}
            aria-invalid={questionError}
            className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base text-cream placeholder:text-mist focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
          />
          {questionError && (
            <p id="intake-question-error" role="alert" className="mt-2 text-sm text-red-300">
              {isQuick
                ? "Please write your question first, then draw your card."
                : "Please write your question first, then review your reading."}
            </p>
          )}
          <p className="mt-2 text-xs text-mist">Ask like this, or tap one to start from it:</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {/* AF-046: chips come from this area's own examples,
                so the Love form never shows a career question. */}
            {category.examples.map((ex) => (
              <button key={ex} type="button" onClick={() => { setQuestion(ex); setQuestionError(false); }} className="rounded-full border border-gold/30 px-3 py-2.5 min-h-[44px] text-xs text-cream/90 hover:bg-gold/10">
                {ex}
              </button>
            ))}
          </div>
        </div>

        {f.config.maxAdditionalQuestions > 0 && (
          <div className="space-y-4 border-t border-gold/20 pt-5">
            {f.additionalQuestions.map((aq, idx) => (
              <div key={idx}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={`intake-additional-q-${idx}`}
                    className="block text-sm font-medium text-cream"
                  >
                    Additional question {idx + 1}{" "}
                    <span className="font-normal text-mist">(optional · 2 cards)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => f.removeAdditionalQuestion(idx)}
                    className="min-h-11 cursor-pointer px-2 text-xs text-mist underline underline-offset-4 hover:text-cream"
                  >
                    Remove
                  </button>
                </div>
                <textarea
                  name={`additionalQuestion-${idx}`}
                  id={`intake-additional-q-${idx}`}
                  rows={2}
                  maxLength={300}
                  value={aq}
                  onChange={(e) => f.updateAdditionalQuestion(idx, e.target.value)}
                  placeholder="Ask one related follow-on question for its own two-card pair…"
                  className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base text-cream placeholder:text-mist focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                />
              </div>
            ))}

            {f.additionalQuestions.length < f.config.maxAdditionalQuestions && (
              <button
                type="button"
                onClick={f.addAdditionalQuestion}
                className="min-h-11 cursor-pointer rounded-xl border border-gold/30 px-4 py-2.5 text-sm font-medium text-goldbright hover:bg-gold/10"
              >
                + Add another question ({f.additionalQuestions.length + 1} of{" "}
                {f.config.maxAdditionalQuestions} optional · 2 cards each)
              </button>
            )}

            {f.config.maxAdditionalQuestions === 1 && (
              <p className="text-xs text-mist">
                Have up to 3 additional questions?{" "}
                <button
                  type="button"
                  onClick={f.switchToDeepReading}
                  className="min-h-11 cursor-pointer font-semibold text-goldbright underline underline-offset-4"
                >
                  Switch to Deep Reading · 300 credits
                </button>
              </p>
            )}
          </div>
        )}
      </div>

      {isQuick && error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm alert-error-text">
          {error}
          {isBalanceStop(error) && (
            <>
              {" "}
              <Link href="/pricing" className="font-semibold text-goldbright underline underline-offset-4">
                Get credits
              </Link>
            </>
          )}
        </p>
      )}

      <div className="mt-8 flex gap-3">
        {isQuick || isLocked ? (
          <Link
            href="/spreads"
            className="btn-ghost inline-flex min-h-11 items-center justify-center rounded-xl px-6 py-3.5 font-semibold"
          >
            All spreads
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => setStep("category")}
            className="btn-ghost rounded-xl px-6 py-3.5 font-semibold"
          >
            Back
          </button>
        )}
        {/* Batch 3.1 (#45/#46): the button stays enabled. An empty
            question shows the inline error under the field and focuses
            it, instead of a disabled control with no explanation. */}
        <button
          type="button"
          onClick={() => {
            const missing = firstMissingField();
            if (missing) {
              // Mark every missing required field (and the question)
              // so each shows its own inline error, then focus the
              // first one. The button stays enabled, same as the
              // question-only pattern from Batch 3.1.
              const errs: Record<string, boolean> = {};
              for (const field of category.fields) {
                if (field.required && !answers[field.key]?.trim()) errs[field.key] = true;
              }
              if (!question.trim()) errs.question = true;
              setFieldErrors(errs);
              setQuestionError(!question.trim());
              if (missing === "question") {
                questionRef.current?.focus();
              } else {
                fieldRefs.current[missing]?.focus();
              }
              return;
            }
            setFieldErrors({});
            setQuestionError(false);
            setOriginalQuestion(question);
            setSuggestionDismissed(false);
            if (isQuick) {
              beginDraw();
              return;
            }
            setStep("confirm");
          }}
          className="btn-gold flex-1 rounded-xl px-6 py-3.5 font-bold"
        >
          {isQuick ? "✦ Draw my card" : "Review my reading"}
        </button>
      </div>
    </>
  );
}

/** Step 3: review, optional rewrite suggestion, then draw. */
export function ConfirmStep({ f, category }: { f: IntakeState; category: IntakeCategory }) {
  const { spread, setStep, answers, question, setQuestion, suggestionDismissed, setSuggestionDismissed, error, isFreeAvailable, questionSuggestion, beginDraw } = f;
  const headingRef = useStepFocus<HTMLHeadingElement>();
  // Intake fields restoration: the details the seeker filled in,
  // shown back for a check. Birthdays are left out (they never
  // leave the device) and empty optional fields are left out too.
  // Long answers are cut to about two lines.
  const filledDetails = category.fields.filter(
    (field) => !SENSITIVE_KEYS.includes(field.key) && answers[field.key]?.trim()
  );
  const truncateDetail = (value: string) =>
    value.length > 140 ? `${value.slice(0, 140)}…` : value;
  const confirmStepNumber = f.config.stepOrder.indexOf("confirm") + 1;
  const drawCount = expectedPositionsForDraw(spread, f.filledAdditionalQuestions.length).length;
  return (
    <>
      <p className="text-sm text-gold">
        Step {confirmStepNumber} of {f.config.stepOrder.length}
      </p>
      <h1 ref={headingRef} tabIndex={-1} className="mt-3 scroll-mt-32 font-display text-4xl text-goldbright outline-none! sm:text-5xl">
        Check and draw
      </h1>

      <div className="mt-8 rounded-3xl border border-gold/25 bg-panel/60 p-6 text-left sm:p-8">
        <dl className="space-y-4 text-sm">
          <div>
            <dt className="text-sm text-mist">Spread</dt>
            <dd className="mt-1 font-display text-xl text-cream">{spread.name} · <span className="font-body text-goldbright">{drawCount}</span> {drawCount === 1 ? "card" : "cards"}</dd>
          </div>
          <div>
            <dt className="text-sm text-mist">Area</dt>
            <dd className="mt-1 text-cream">{category.name}</dd>
          </div>
          {filledDetails.length > 0 && (
            <div>
              <dt className="text-sm text-mist">Your details</dt>
              <dd className="mt-1 space-y-1 text-cream">
                {filledDetails.map((field) => (
                  <p key={field.key}>
                    <span className="text-mist">{field.label.replace(/ \(optional\)$/, "")}: </span>
                    {truncateDetail(answers[field.key].trim())}
                  </p>
                ))}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-sm text-mist">Your question</dt>
            <dd className="mt-1">
              {/* Batch 3.1 (#39): same two-row textarea as the form step,
                  so the question is editable here without being cut off. */}
              <textarea
                name="question"
                rows={2}
                maxLength={300}
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  setSuggestionDismissed(false);
                }}
                aria-label="Your question"
                className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base italic text-cream focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
              />
            </dd>
          </div>
          {f.filledAdditionalQuestions.length > 0 && (
            <div>
              <dt className="text-sm text-mist">Additional questions (2 cards each)</dt>
              <dd className="mt-1 space-y-1 text-cream">
                {f.filledAdditionalQuestions.map((aq, idx) => (
                  <p key={idx} className="italic">
                    {idx + 1}. {aq}
                  </p>
                ))}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-sm text-mist">Cost</dt>
            <dd className="mt-1 text-cream">
              {isFreeAvailable
                ? "Free · your first Quick Insight, no credits needed"
                : `${creditsLabel(readingCostForSpreadCards(spread.cards))} · personalized AI interpretation`}
            </dd>
          </div>
        </dl>
        <p className="mt-4 text-sm leading-relaxed text-cream/85">
          Nothing is charged until you reveal your reading. If the
          reading fails, you aren&apos;t charged.
        </p>
        <p className="mt-3 text-xs text-mist">
          How your story is handled:{" "}
          <Link href="/privacy" className="text-goldbright underline underline-offset-4">
            Privacy
          </Link>
        </p>
      </div>

      {questionSuggestion && !suggestionDismissed && (
        <div className="mt-6 rounded-2xl border border-gold/25 bg-panel/60 p-4 text-left">
          <p className="text-sm text-mist">
            Suggested stronger version
          </p>
          <p className="mt-2 text-sm italic text-cream">
            “{questionSuggestion}”
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setQuestion(questionSuggestion)}
              className="btn-gold rounded-xl px-4 py-3 text-sm font-bold"
            >
              Use suggestion
            </button>
            <button
              type="button"
              onClick={() => setSuggestionDismissed(true)}
              className="btn-ghost rounded-xl px-4 py-3 text-sm font-semibold"
            >
              Keep mine
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm alert-error-text">
          {error}
          {/* Batch 3.1 (dead end): a zero-Oracle user gets a way
              forward, not just a stop sign. Matches both the
              client-side message and the server 402 ("You need 200
              credits for this reading..."), which fires when the
              client balance is stale or unknown. */}
          {isBalanceStop(error) && (
            <>
              {" "}
              <Link href="/pricing" className="font-semibold text-goldbright underline underline-offset-4">
                Get credits
              </Link>
            </>
          )}
        </p>
      )}

      <div className="mt-8 flex gap-3">
        <button
          type="button"
          onClick={() => setStep("form")}
          className="btn-ghost rounded-xl px-6 py-3.5 font-semibold"
        >
          Back
        </button>
        <button
          type="button"
          onClick={beginDraw}
          className="btn-gold flex-1 rounded-xl px-6 py-3.5 text-lg font-bold disabled:cursor-wait disabled:opacity-100 disabled:saturate-50"
        >
          ✦ Continue · draw the cards
        </button>
      </div>
    </>
  );
}

/** The drawn cards, a one-word impression, then generation. */
export function ImpressionStep({ f, drawnCards }: { f: IntakeState; drawnCards: DrawnCard[] }) {
  const { setStep, impression, setImpression, error, busy, generationFailed, beginGeneration, retryGeneration, isFreeAvailable } = f;
  const headingRef = useStepFocus<HTMLHeadingElement>();
  // Batch 8 (gist deal-in): the cards are dealt in from above with a
  // random rotation and a scale, one after another (a 100ms stagger),
  // so the spread feels dealt rather than pasted. The rotation is
  // deterministic per index (-5..+5deg) so it is stable across
  // renders. Skipped for reduced motion.
  const reduceMotion = useReducedMotion() ?? false;
  return (
    <>
      <p className="text-sm text-gold">
        {drawnCards.length === 1 ? "Your card is drawn" : "Your cards are drawn"}
      </p>
      <h1 ref={headingRef} tabIndex={-1} className="mt-3 scroll-mt-32 font-display text-4xl text-goldbright outline-none! sm:text-5xl">
        First, what do you see?
      </h1>
      <p className="mt-3 max-w-md text-sm text-cream/75">
        One word, if you like. We&apos;ll include it in your reading.
      </p>

      {/* Cards, not names only, approved 2026-11-04: the
          impression step used to list card names as text, so
          "what do you see" had nothing to see, and a reversed
          card had no visual cue. Now the drawn faces show,
          reversed cards rotate 180 degrees via TarotCard,
          and the position is the card label. Smaller cards
          for larger spreads so the row fits at 390px. */}
      <div className="mx-auto mt-8 flex max-w-2xl flex-wrap items-start justify-center gap-4 sm:gap-6">
        {drawnCards.map((d, i) => (
          <motion.div
            key={d.positionKey}
            initial={reduceMotion ? false : { opacity: 0, y: -48, scale: 1.12, rotate: ((i * 7) % 11) - 5 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
            // transitions.dev 150-250ms band: was duration 0.5s with
            // stagger 0.1s per card, same deal-in as ReadingSections. Now
            // 0.25s, stagger 0.04s capped at 0.2s, last card done
            // by 0.45s.
            transition={{ duration: 0.25, delay: reduceMotion ? 0 : Math.min(i * 0.04, 0.2), ease: "easeOut" }}
          >
            <TarotCard
              cardId={d.cardId}
              reversed={d.reversed}
              revealed
              disabled
              size={drawnCards.length > 3 ? "sm" : "md"}
              label={d.position}
            />
          </motion.div>
        ))}
      </div>

      <p className="mt-4 text-center text-xs text-mist">
        Reversed cards are shown upside down.
      </p>
      <div className="mx-auto mt-6 max-w-md">
        <label
          htmlFor="intake-impression"
          className="mb-1.5 block text-left text-sm font-medium text-cream"
        >
          One word for your first reaction (optional)
        </label>
        <input
          name="impression"
          id="intake-impression"
          type="text"
          value={impression}
          onChange={(e) => setImpression(e.target.value)}
          placeholder="e.g. hopeful"
          maxLength={40}
          className="w-full rounded-xl border border-gold/25 bg-panel/70 px-4 py-3 text-base text-cream placeholder:text-mist focus:border-gold/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
        />
      </div>

      {error && (
        <p role="alert" className="mx-auto mt-4 max-w-md rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm alert-error-text">
          {error}
          {/* Batch 3.1 (dead end): a zero-Oracle user gets a way
              forward, not just a stop sign. Matches both the
              client-side message and the server 402 ("You need 200
              credits for this reading..."), which fires when the
              client balance is stale or unknown. */}
          {isBalanceStop(error) && (
            <>
              {" "}
              <Link href="/pricing" className="font-semibold text-goldbright underline underline-offset-4">
                Get credits
              </Link>
            </>
          )}
        </p>
      )}

      {generationFailed && (
        <div className="mx-auto mt-4 max-w-md space-y-3">
          <button
            type="button"
            onClick={retryGeneration}
            disabled={busy}
            className="w-full rounded-xl border border-gold/40 px-4 py-3 text-sm font-semibold text-goldbright hover:bg-gold/15 disabled:opacity-100 disabled:saturate-50"
          >
            Try again
          </button>
        </div>
      )}

      <div className="mx-auto mt-8 flex max-w-md gap-3">
        <button
          type="button"
          onClick={() => setStep(f.config.skipsConfirm ? "form" : "confirm")}
          className="btn-ghost rounded-xl px-6 py-3.5 font-semibold"
        >
          Back
        </button>
        <div className="flex-1">
          {/* Batch 3.2 (#6): the cost is shown before the reveal
              tap, so the slide is never a surprise charge. The
              ritual itself stays (Velu's decision, 2026-11-16).
              CodeRabbit: <output> carries implicit status
              semantics, so a price change (free to paid) is
              announced without moving focus. */}
          <output className="mb-2 block text-center text-sm text-cream/85">
            {isFreeAvailable
              ? "Free · your first Quick Insight"
              : `${creditsLabel(readingCostForSpreadCards(f.spread.cards))} · only charged when your reading is ready`}
          </output>
          {/* Batch 3.2: brand hex values, not the old gold.
              These are real hex, not CSS variables, because
              SlideCommit computes its on-colours from hex. */}
          <SlideCommit
            label="✦ Reveal my reading"
            doneLabel="Reading ready"
            errorLabel="Try again"
            onConfirm={beginGeneration}
            disabled={busy}
            width={250}
            trackColor={BRAND.panel}
            handleColor={BRAND.gold}
            successColor={BRAND.gold}
            dangerColor={BRAND.danger}
          />
        </div>
      </div>
    </>
  );
}

// Wait-screen auto-follow (Velu 2026-11-18): while the reading
// streams in, the page follows the newest line so it stays in view,
// hand-built, no dependency. The page itself scrolls (window), not
// an inner box, and the footer sits below the text, so "the bottom"
// means the end of the streamed text block, not the document end.
//
// - Quiet: it only scrolls when the newest line has gone below the
//   viewport, and only by the distance needed to bring it back to
//   just above the viewport bottom (FOLLOW_MARGIN_PX). Text flushes
//   every 150ms (useIntakeFlow), so each move is a line or two.
// - Respects the user: any upward scroll while the newest line is
//   out of view pauses following (our own scrolls only ever go
//   down, so they never pause it). Following resumes once the
//   newest line is back in view, by scrolling down to it or by the
//   text arriving where they are (e.g. a retry clears the text).
// - Reduced motion: the same live matchMedia check the charts
//   result scroll uses (useChartsClient.ts), read at each scroll so
//   a mid-session change applies. Reduced motion gets "auto", and
//   globals.css sets html scroll-behavior: auto under
//   prefers-reduced-motion: reduce, so the move is instant, never
//   smooth. Nothing in the rendered tree branches on it.
export const FOLLOW_MARGIN_PX = 24;

/** Is the end of the streamed text in view (with a little slack
 * below the fold)? An end above the viewport (the reader has scrolled
 * past it, into the footer) is not in view, so an upward keyboard or
 * scrollbar scroll from there pauses following (Codex P2 2026-11-19). */
export function isFollowEndInView(endBottom: number, viewportHeight: number): boolean {
  return endBottom >= 0 && endBottom <= viewportHeight + FOLLOW_MARGIN_PX;
}

/** On a scroll event: keep following, pause, or resume.
 * Direction-aware: an upward scroll never resumes following, even
 * with the end still in the slack, so the first scroll events of a
 * wheel-up cannot undo the wheel listener's pause mid-gesture. */
export function nextFollowing(
  following: boolean,
  endBottom: number,
  viewportHeight: number,
  scrollY: number,
  lastScrollY: number,
): boolean {
  const inView = isFollowEndInView(endBottom, viewportHeight);
  if (scrollY < lastScrollY) return inView ? following : false;
  if (inView) return true;
  return following;
}

/** Pixels to scroll so the newest line sits just above the
 * viewport bottom; 0 when it is already there. */
export function followScrollDelta(endBottom: number, viewportHeight: number): number {
  const delta = endBottom - (viewportHeight - FOLLOW_MARGIN_PX);
  return delta > 0 ? Math.ceil(delta) : 0;
}

export function followScrollBehavior(reduce: boolean): ScrollBehavior {
  return reduce ? "auto" : "smooth";
}

// How long after the user's last upward input the follow stays
// hands-off (no resume, no scroll), so a smooth wheel/touch scroll up
// is never cancelled by a follow scrollBy mid-gesture.
const FOLLOW_PAUSE_MS = 400;

export function useWaitAutoFollow<T extends HTMLElement>(streamedText: string) {
  const endRef = useRef<T>(null);
  const followingRef = useRef(true);
  // Time of the user's last upward input (wheel up, touch drag down,
  // or any upward scroll: the follow's own scrolls only go down).
  const lastUpAtRef = useRef(0);
  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y < lastY) lastUpAtRef.current = Date.now();
      const el = endRef.current;
      if (el) {
        followingRef.current = nextFollowing(
          followingRef.current,
          el.getBoundingClientRect().bottom,
          window.innerHeight,
          y,
          lastY,
        );
      }
      lastY = y;
    };
    // Pause on the user's input itself, not only on scrollY after the
    // fact. html has scroll-behavior: smooth (globals.css), so a wheel
    // or touch scroll up is a smooth animation, and the next follow
    // scrollBy (every 150ms text flush) cancels it before the page
    // moves up: the scroll listener then only sees scrollY growing and
    // never pauses. So the pause must register on the input event,
    // synchronously, before the next text flush. The scroll listener
    // above stays as the backstop (keyboard, scrollbar drags).
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) followingRef.current = false;
      if (e.deltaY < 0) lastUpAtRef.current = Date.now();
    };
    let touchStartY = 0;
    const onTouchStart = (e: TouchEvent) => {
      touchStartY = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY;
      // Finger moving down = page scrolling up.
      if (y !== undefined && y - touchStartY > 8) followingRef.current = false;
      if (y !== undefined && y - touchStartY > 8) lastUpAtRef.current = Date.now();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
    };
  }, []);
  useEffect(() => {
    // The user just scrolled up: do not resume and do not scroll, or
    // a follow scrollBy cancels their smooth scroll mid-gesture.
    if (Date.now() - lastUpAtRef.current < FOLLOW_PAUSE_MS) return;
    const el = endRef.current;
    if (!el) return;
    const endBottom = el.getBoundingClientRect().bottom;
    if (isFollowEndInView(endBottom, window.innerHeight)) followingRef.current = true;
    if (!followingRef.current) return;
    const delta = followScrollDelta(endBottom, window.innerHeight);
    if (delta === 0) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: delta, behavior: followScrollBehavior(reduce) });
  }, [streamedText]);
  return endRef;
}

/** The wait screen, as its own component so it mounts after the
 * previous step exits (AnimatePresence mode="wait") and the focus
 * hook fires at the right moment. An effect in IntakeFlow keyed on
 * `step` cannot do this: it runs while the old step is still
 * exiting, the div is not in the DOM yet, and nothing re-runs it
 * (Batch 3a review B1). The container has aria-live="polite" inside
 * ReadingWait, so focusing it reads the current line once and later
 * line updates announce themselves.
 * Batch 2b (SSE): once the interpretation starts streaming in,
 * the wait screen shows it live (via the static ReadingText, the
 * same renderer as the reading page, so there is no typewriter and
 * no reveal on reopen). Until the first text arrives it shows the
 * rotating status lines. Nothing here claims the reading is saved:
 * the `done` event is the save confirmation, and only then does the
 * flow navigate to the reading page.
 * Auto-follow (2026-11-18): useWaitAutoFollow keeps the newest
 * streamed line in view; see the comment above it. */
export function ProcessingStage({
  activeStep,
  complete,
  streamedText,
  drawnCards,
  support,
  question,
  wasReset,
}: {
  activeStep: number;
  complete: boolean;
  streamedText: string;
  drawnCards?: DrawnCard[] | null;
  support?: SupportPanelData | null;
  question?: string;
  wasReset?: boolean;
}) {
  const ref = useStepFocus<HTMLDivElement>();
  const followRef = useWaitAutoFollow<HTMLDivElement>(streamedText);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      aria-label="Creating your reading"
      className={`flex scroll-mt-32 flex-col items-center text-center outline-none! ${
        streamedText.length > 0 ? "py-4" : "min-h-[55vh] justify-center"
      }`}
    >
      {/* Batch 1 (S1) Tier B: the support panel sits ABOVE the reading. */}
      {support && <SupportPanel panel={support} />}
      {question?.trim() && (
        <p className="mb-5 max-w-lg text-sm italic text-cream/80">
          &ldquo;{question.trim()}&rdquo;
        </p>
      )}
      <ReadingWait activeStep={activeStep} complete={complete} drawnCards={drawnCards} />
      {wasReset && streamedText.length === 0 && !complete && (
        <p className="mt-3 text-xs text-mist">
          Refining your reading with a second pass…
        </p>
      )}
      {streamedText.length > 0 && (
        <div className="mt-8 w-full text-left">
          <p className="text-sm text-gold">Writing your reading</p>
          <ReadingDisclaimer className="mt-1" />
          {/* AGENTS.md self-check exception (same reasoning as the
              pricing pill span, PR #152; Codex P1 on PR #171): the
              follow wrapper is deliberately a raw <div>, not an
              Astryx component. It is pre-existing (main had
              <div className="mt-3"> here); this PR only adds the
              ref. No Astryx primitive fits a ref-hosting plain block
              wrapper: VStack forwards a ref, but every Stack is a
              flex container, which makes ReadingText's root a flex
              item with its own formatting context, so a leading or
              trailing "---" rule's my-4 margin stops collapsing
              through the wrapper and its measured bottom edge moves.
              useWaitAutoFollow reads getBoundingClientRect().bottom
              on this real DOM node, so it must stay a plain block. */}
          <div ref={followRef} className="mt-3">
            <ReadingText text={streamedText} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Batch 1 (S1) Tier A: the support panel instead of a reading. */
export function SupportStep({ children }: { children: ReactNode }) {
  const ref = useStepFocus<HTMLDivElement>();
  return (
    <div ref={ref} tabIndex={-1} aria-label="Support" className="scroll-mt-32 outline-none!">
      {children}
      <p className="mx-auto mt-6 max-w-3xl text-sm text-mist">
        <Link href="/" className="font-semibold text-goldbright underline underline-offset-4">
          Back to home
        </Link>
      </p>
    </div>
  );
}

export function StepDots({
  step,
  order = ["category", "form", "confirm", "processing"],
  labels = ["Area", "Story", "Confirm", "Reading"],
}: {
  step: Step;
  order?: SpreadStepDot[];
  labels?: string[];
}) {
  const current = order.indexOf(step as SpreadStepDot);
  return (
    <ul className="mb-8 flex items-center justify-center gap-2" role="list" aria-label="Reading steps">
      {order.map((s, i) => (
        /* Batch 3.1 (#85): the step name is announced even on mobile,
           where the visible label is hidden. */
        <li
          key={s}
          aria-current={i === current ? "step" : undefined}
          aria-label={`Step ${i + 1}: ${labels[i]}`}
          className="flex items-center gap-2"
        >
          <div
            className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs font-bold ${
              i <= current
                ? "border-gold bg-gold text-ink"
                : "border-gold/30 text-mist"
            }`}
          >
            {i + 1}
          </div>
          <span className={`hidden text-xs sm:inline ${i <= current ? "text-goldbright" : "text-mist"}`}>
            {labels[i]}
          </span>
          {i < order.length - 1 && <div className="mx-1 h-px w-6 bg-gold/30" />}
        </li>
      ))}
    </ul>
  );
}
