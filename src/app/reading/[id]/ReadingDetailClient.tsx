"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import ShareReading from "@/components/ShareReading";
import SupportPanel from "@/components/SupportPanel";
import { useFollowUp, useReading, useReadingField } from "./useReadingDetail";
import {
  AtAGlance,
  CardMeanings,
  CardRow,
  Interpretation,
  FollowUpThread,
  GuestKeepNotice,
  ThreeCardNudge,
  NewReadingPrompt,
  NextStepPanel,
  NotePanel,
  ReadingHeader,
  ReadingHeirloom,
  RevisitPanel,
} from "./ReadingSections";

/**
 * Reading detail: full cards + interpretation + share + "Ask a follow-up" upsell.
 * F30 (2026-11-09): a thin shell. State lives in the hooks in
 * useReadingDetail.ts; each visual section is in ReadingSections.tsx.
 */
export default function ReadingDetail({ id }: { id: string }) {
  const { user, loading, authFailed, loadError } = useAuth();
  // Save-prompt nit (2026-11-24): guest-only UI waits for auth to
  // resolve. The reading loads from localStorage at once, but /me
  // takes ~2 s live, so `!user` alone flashed "Sign in to save this
  // reading" at signed-in users on every fresh load. An auth error
  // (authFailed / loadError) also leaves user null, but the session
  // is then unknown, not guest, so it must not count as guest either.
  const isGuest = !loading && !user && !authFailed && !loadError;
  const { reading, setReading } = useReading(id, user);
  const [zoomCard, setZoomCard] = useState<string | null>(null);
  // M1.1: the one next step the seeker chooses after reading. Kept in
  // local state for editing, saved onto the reading on Save.
  const nextStep = useReadingField(reading, setReading, (r) => r.nextStep);
  // M2.2: 7-day revisit note.
  const revisit = useReadingField(reading, setReading, (r) => r.revisitNote);
  // Phase E (item 8): the general note field, separate from the
  // revisit note.
  const note = useReadingField(reading, setReading, (r) => r.note);
  // M2.1: follow-up thread state
  const followUp = useFollowUp(reading, setReading);

  if (reading === undefined) {
    return <p className="py-20 text-center text-mist">Loading…</p>;
  }

  if (reading === null) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <h1 className="font-display text-4xl text-goldbright">Reading not found</h1>
        <p className="mt-4 text-cream/75">
          This reading is not in your journal on this device.
        </p>
        <Link href="/spreads" className="btn-gold mt-8 inline-block rounded-xl px-8 py-3 font-bold">
          Choose a spread
        </Link>
      </div>
    );
  }

  const hasFollowUpThread = Boolean(
    reading.aiGenerated && reading.interpretation && !reading.chartSummary
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      {/* Batch 3.3 (#70): the reading first. The guest save prompt
          and the three-card nudge used to sit above the cards and
          the interpretation; they now live in the actions below.
          Order: question, cards, interpretation, at-a-glance, card
          meanings, then actions. */}
      <ReadingHeader reading={reading} />
      {/* Batch 1 (S1) Tier B: the support panel comes before the reading. */}
      {reading.supportTier === "B" && <SupportPanel tier="B" />}
      <CardRow reading={reading} zoomCard={zoomCard} setZoomCard={setZoomCard} />
      {/* Batch 6c: the interpretation first, the card blocks in one
          collapsed section below it. */}
      <Interpretation reading={reading} onZoomCard={setZoomCard} />
      <AtAGlance reading={reading} />
      <CardMeanings reading={reading} />

      <p className="mt-10 max-w-3xl text-left text-sm text-mist">
        Your story is not shown here on purpose: it was used for this reading only and is not saved.
      </p>

      <NextStepPanel field={nextStep} />
      <NotePanel reading={reading} field={note} />
      <RevisitPanel reading={reading} field={revisit} />

      {/* Batch 3.3 (#8): the actions are two panels, not one mixed
          one. "Ask more" is everything that continues the reading;
          "Keep and share" is everything that saves or sends it. */}
      <section aria-label="Ask more" className="mx-auto mt-10 flex max-w-3xl flex-col items-start gap-4 rounded-3xl border border-gold/25 bg-panel/60 p-6 text-left sm:p-8">
        <h2 className="font-display text-2xl text-cream">Ask more</h2>
        {reading.free && reading.spreadSlug === "quick-insight" && <ThreeCardNudge />}
        {hasFollowUpThread && (
          <FollowUpThread reading={reading} isGuest={isGuest} f={followUp} onZoomCard={setZoomCard} />
        )}
        {!hasFollowUpThread && <NewReadingPrompt />}
        <p className="text-sm text-mist">
          Want the astrology side of this question?{" "}
          <Link href="/charts" className="font-semibold text-goldbright underline underline-offset-4">
            Cast a birth chart for this question
          </Link>
        </p>
      </section>

      <section aria-label="Keep and share" className="mx-auto mt-6 flex max-w-3xl flex-col items-start gap-4 rounded-3xl border border-gold/25 bg-panel/60 p-6 text-left sm:p-8">
        <h2 className="font-display text-2xl text-cream">Keep and share</h2>
        {isGuest && <GuestKeepNotice />}
        {/* Batch 1 (S4): no story-card share on a Tier B reading. */}
        {reading.supportTier !== "B" && (
          <ShareReading
            spreadName={reading.spreadName}
            drawn={reading.cards}
            date={reading.createdAt}
            interpretation={reading.interpretation}
          />
        )}
        <ReadingHeirloom reading={reading} />
      </section>

      <p className="mt-8 max-w-md text-left text-xs italic leading-relaxed text-mist">
        For reflection and perspective, not guaranteed predictions.
      </p>
    </div>
  );
}
