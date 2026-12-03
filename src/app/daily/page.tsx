"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import {
  getDailyCard,
  setDailyCard,
  getDailyPracticeDays,
  getReading,
  makeReading,
  type DailyCardState,
} from "@/lib/storage";
import { useAuth } from "@/components/AuthProvider";
import { getCard, orientationKeywords, orientationMeaning } from "@/lib/cards";
import { drawSingle } from "@/lib/tarot";
import TarotCard from "@/components/TarotCard";
import CardModal from "@/components/CardModal";
import { trackDailyCardDrawn } from "@/components/Analytics";
import HoldCard from "@/components/HoldCard";
import HoloCard from "@/components/HoloCard";
import HeroVideo from "@/components/HeroVideo";
import Link from "next/link";

type Phase = "idle" | "shuffling" | "revealed";

/**
 * Daily Card: one free card per day, zero intake, zero friction.
 * The drawn card is stored with the date; returning the same day shows it.
 */
export default function DailyPage() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [daily, setDaily] = useState<DailyCardState | null>(null);
  // Phase E (item 6): the streak badge is gone. Practice is counted
  // in days practiced, total and in the last 30, and never resets.
  const [practice, setPractice] = useState({ total: 0, last30: 0 });
  const [zoomOpen, setZoomOpen] = useState(false);
  const drawTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Batch 3.4 (#19): on a same-day return the card is already
  // there, so focus it so a keyboard or screen-reader user lands
  // on it straight away. A fresh draw does not focus (the user
  // just held the button and the card is animating in).
  const cardButtonRef = useRef<HTMLButtonElement>(null);
  const isReturnRef = useRef(false);
  const { persistReading, updateReading } = useAuth();
  // Evening return: one line on where the card's quality showed up.
  const [reflection, setReflection] = useState("");
  const [reflectionSaved, setReflectionSaved] = useState(false);

  // Phase E (item 6): the daily card is kept as a lightweight
  // journal entry (date, card, orientation, one-line note) so the
  // timeline and Pattern Mirror can see it. One entry per day, by
  // id; drawing again the same day returns the same card and the
  // same entry.
  // Stable (useCallback, empty deps): it only uses module-level
  // helpers and setState setters, so the mount effect can depend on it.
  const saveDailyEntry = useCallback(async (state: DailyCardState) => {
    const id = `daily-${state.date}`;
    const existing = getReading(id);
    if (existing) {
      if (existing.note) {
        setReflection(existing.note);
        setReflectionSaved(true);
      }
      return;
    }
    const cardInfo = getCard(state.cardId);
    if (!cardInfo) return;
    const entry = {
      ...makeReading({
        spreadSlug: "daily-card",
        spreadName: "Daily card",
        cards: [{ cardId: state.cardId, reversed: state.reversed, position: "Daily", positionKey: "daily" }],
        interpretation: null,
        aiGenerated: false,
        free: true,
      }),
      id,
    };
    await persistReading(entry);
  }, [persistReading]);

  useEffect(() => {
    const existing = getDailyCard();
    queueMicrotask(() => {
      if (existing) {
        setDaily(existing);
        setPhase("revealed");
        // Batch 3.4 (#19): a same-day return, so the revealed card
        // gets focus once it renders (see the focus effect below).
        isReturnRef.current = true;
        void saveDailyEntry(existing);
      }
      setPractice(getDailyPracticeDays());
    });
    return () => {
      if (drawTimer.current) clearTimeout(drawTimer.current);
    };
  }, [saveDailyEntry]);

  // Batch 3.4 (#19): focus the revealed card on a same-day return.
  useEffect(() => {
    if (phase === "revealed" && isReturnRef.current && cardButtonRef.current) {
      cardButtonRef.current.focus();
      isReturnRef.current = false;
    }
  }, [phase]);

  const reduceMotion = useReducedMotion();

  const draw = () => {
    setPhase("shuffling");
    // A short ritual pause before the card appears.
    if (drawTimer.current) clearTimeout(drawTimer.current);
    drawTimer.current = setTimeout(() => {
      const d = drawSingle();
      const saved = setDailyCard(d.cardId, d.reversed);
      setDaily(saved);
      setPractice(getDailyPracticeDays());
      setPhase("revealed");
      trackDailyCardDrawn();
      void saveDailyEntry(saved);
    }, 1400);
  };

  const saveReflection = async () => {
    if (!daily || !reflection.trim()) return;
    await updateReading(`daily-${daily.date}`, { note: reflection.trim() });
    setReflectionSaved(true);
  };

  const card = daily ? getCard(daily.cardId) : null;

  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center px-4 py-12 sm:px-6">
      {/* Hero video background (Velu, 2026-11-18, revised
          2026-11-18: "make the video as bg, not as a section"):
          his own Flow deck-shuffle loop plays behind the heading
          and intro, with its own dark scrim between the video and
          the text, so the heading stays readable even on the
          bright mid-shuffle frames. The hold-to-draw card below
          stays outside this hero area and untouched. Reduced-
          motion visitors get the poster still, never an
          autoplaying video. */}
      <section className="relative w-full overflow-hidden rounded-3xl border border-gold/25 bg-panel/60">
        <HeroVideo />
        <div className="relative flex flex-col items-start px-4 py-10 sm:py-12">
          <h1 className="mt-3 text-left font-display text-5xl text-goldbright sm:text-6xl">
            Your Daily Card
          </h1>
          <p className="mt-4 max-w-md text-left text-cream/75">
            One card, free forever, to think about today.
          </p>
          {practice.total >= 1 && (
            <motion.p
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="mt-4 inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/10 px-4 py-1.5 text-sm font-semibold text-goldbright"
            >
              Practiced {practice.total} {practice.total === 1 ? "day" : "days"}
              {practice.last30 !== practice.total && ` · ${practice.last30} in the last 30 days`}
            </motion.p>
          )}
        </div>
      </section>

      <div className="mt-10 flex min-h-[24rem] w-full flex-col items-center justify-center">
        <AnimatePresence mode="wait">
          {phase === "idle" && (
            <motion.div
              key="idle"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center"
            >
              {/* Velu's 2026-11-16 push-gate decision: keep the "Draw
                  now" tap alternative gone, and make the card itself
                  hold-and-press instead of a separate button, showing
                  a progress bar. The hold ritual stays (his standing
                  decision); the card is the hold target (HoldCard),
                  the bar under it fills during the hold, and a tap
                  never draws. This replaces the audit's F26 fix
                  (a separate hold button below the card), which kept
                  a separate button. AF-048's tap alternative stays gone. */}
              <HoldCard holdTime={1200} onHold={draw} className="mt-4" />
            </motion.div>
          )}

          {phase === "shuffling" && (
            <motion.div
              key="shuffling"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center"
              aria-live="polite"
            >
              <motion.div
                animate={{ rotate: [0, -4, 4, -3, 3, 0], y: [0, -10, 0] }}
                transition={{ duration: 1.3, ease: "easeInOut" }}
              >
                {/* transitions.dev: the 1.3s shuffle shake is deliberate,
                    not a reveal — it spans the 1400ms ritual pause
                    before the card appears (draw timer below). Retime
                    it and the shake would finish long before the card
                    lands. Left alone by the /daily timing fix. */}
                <TarotCard
                  cardId={null}
                  size="lg"
                  disabled
                  // transitions.dev 150-250ms band, scoped to /daily:
                  // the flip (0.55s) and burst (0.85/0.9s) live in the
                  // shared TarotCard/CardBurst, used by deck, intake,
                  // reading and charts too, so they are retimed here
                  // via props only. Other pages keep their defaults.
                  // On /daily this card never flips (face-down
                  // shuffling placeholder); the visible reveal is the
                  // HoloCard flip below.
                  flipDuration={0.25}
                  burstDuration={0.25}
                />
              </motion.div>
              <p className="mt-8 font-display text-2xl text-goldbright">
                The lots are being cast…
              </p>
            </motion.div>
          )}

          {phase === "revealed" && card && daily && (
            <motion.div
              key="revealed"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex w-full flex-col items-center"
            >
              {/* Deep UX Batch A2, doc item 10: PixelTransition is
                  replaced on the daily reveal only with a Motion
                  flip reveal, card back to face, gold only. Reduced
                  motion renders the face statically. */}
              <motion.div
                style={{ perspective: 800, width: 220 }}
                initial={reduceMotion ? false : { opacity: 0, rotateY: -90, scale: 0.98 }}
                animate={{ opacity: 1, rotateY: 0, scale: 1 }}
                // transitions.dev 150-250ms band: was 0.8s, the slowest
                // reveal in the app. 0.25s keeps the flip readable
                // without leaving the first frame almost empty.
                transition={{ duration: 0.25, ease: "easeOut" }}
              >
                <button
                  type="button"
                  ref={cardButtonRef}
                  onClick={() => setZoomOpen(true)}
                  aria-label={`Enlarge ${card.name}`}
                  className="block h-full w-full cursor-pointer rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                >
                  <span className={daily.reversed ? "block rotate-180" : "block"}>
                    <HoloCard
                      image={card.image}
                      alt=""
                      preset="gold"
                      // Batch 3.4: the foil colour comes from the
                      // brand token, not the old gold hex. HoloCard
                      // passes it to a CSS custom property, so a
                      // var() reference resolves.
                      foilColor="var(--color-gold)"
                      width={220}
                      radius={22}
                    />
                  </span>
                </button>
              </motion.div>
              <p className="mt-3 text-xs text-mist">
                {daily.reversed ? "Reversed" : "Upright"} · Tap the card to enlarge it.
              </p>
              {zoomOpen && (
                <CardModal cardId={daily.cardId} onClose={() => setZoomOpen(false)} />
              )}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                // transitions.dev 150-250ms band: was delay 0.6s +
                // duration 0.6s, so the meaning panel arrived over a
                // second after the card. 0.1s delay, 0.25s duration.
                transition={{ delay: 0.1, duration: 0.25 }}
                className="mt-8 w-full rounded-3xl border border-gold/25 bg-panel/70 p-6 text-center sm:p-8"
              >
                <h2 className="font-display text-4xl text-cream">
                  {card.name}
                </h2>
                <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                  {orientationKeywords(card, daily.reversed).map((k) => (
                    <span
                      key={k}
                      className="rounded-full border border-gold/40 bg-gold/10 px-3 py-1 text-xs text-goldbright"
                    >
                      {k}
                    </span>
                  ))}
                </div>
                {/* Phase 2, 2.2: the meaning used to type itself out
                    with fake typos, and "Show full meaning now"
                    swapped the component mid-type, which truncated
                    it mid-word ("...De|"). The full meaning now
                    renders at once with a dignified fade-in; there
                    is no partial state left to skip from. */}
                <motion.p
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  // transitions.dev 150-250ms band: was 0.6s.
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  className="mx-auto mt-5 max-w-lg text-left leading-relaxed text-cream/90"
                >
                  {orientationMeaning(card, daily.reversed)}
                </motion.p>
                <p className="mt-6 text-xs italic text-mist">
                  A reflection for today, not a prediction. Come back tomorrow
                  for a new card.
                </p>
                {/* Phase E (item 6): evening return. One line on where
                    the card&apos;s quality showed up today, saved as
                    the note on today&apos;s journal entry. */}
                <div className="mt-6 rounded-2xl border border-gold/25 bg-navydeep/50 p-4 text-left">
                  <label htmlFor="daily-reflection" className="text-sm font-semibold text-goldbright">
                    Evening return
                  </label>
                  <p className="mt-1 text-sm text-cream/75">
                    Where did this card&apos;s quality show up today?
                  </p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input
                      name="reflection"
                      id="daily-reflection"
                      type="text"
                      value={reflection}
                      onChange={(e) => {
                        setReflection(e.target.value);
                        setReflectionSaved(false);
                      }}
                      maxLength={300}
                      placeholder="One line is enough."
                      // Batch 3.4 (#5/#69): 16px text and a 44px
                      // tall field, so it is readable and tappable
                      // (was 14px and ~32px).
                      className="min-w-0 flex-1 rounded-xl border border-gold/30 bg-navy px-3 py-3 text-base text-cream placeholder:text-mist"
                    />
                    <button
                      type="button"
                      onClick={saveReflection}
                      disabled={!reflection.trim()}
                      className="min-h-11 rounded-xl border border-gold/40 px-4 py-3 text-sm font-bold text-goldbright transition hover:bg-gold/10 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Save to journal
                    </button>
                  </div>
                  {reflectionSaved && (
                    <p className="mt-2 text-sm text-cream/75">Saved to your journal.</p>
                  )}
                </div>
                {/* Personal Phase 3: a revealed daily card used to end
                    here. Give the user one obvious next step now,
                    not only tomorrow. Links only, no logic change. */}
                <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
                  <Link
                    href="/spreads/quick-insight"
                    className="btn-gold rounded-xl px-6 py-3 font-bold"
                  >
                    Ask a full reading about this
                  </Link>
                  <Link
                    href="/deck"
                    className="btn-ghost rounded-xl px-6 py-3 font-semibold"
                  >
                    Explore all card meanings
                  </Link>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
