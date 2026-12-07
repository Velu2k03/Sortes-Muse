"use client";

import { AnimatePresence, motion } from "motion/react";
import Breadcrumbs from "@/components/Breadcrumbs";
import SupportPanel from "@/components/SupportPanel";
import { useIntakeFlow } from "./useIntakeFlow";
import {
  CategoryStep,
  ConfirmStep,
  FormStep,
  ImpressionStep,
  ProcessingStage,
  SignInGate,
  SupportStep,
  StepDots,
} from "./IntakeSteps";

/**
 * F30 (2026-11-09): a thin shell. State and actions live in
 * useIntakeFlow.ts; each step's content is in IntakeSteps.tsx. The
 * AnimatePresence children (keyed motion.div wrappers) stay here so
 * the step transitions are unchanged.
 */
export default function IntakeFlow({ slug }: { slug: string }) {
  const f = useIntakeFlow(slug);
  const { spread, step, category, drawnCards, processingLine, processingComplete, streamedText, support } = f;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      {/* Phase F: the flow sits under Readings, so the way back is visible. */}
      <Breadcrumbs
        trail={[
          { href: "/", label: "Home" },
          { href: "/spreads", label: "Spreads" },
          { label: spread.name },
        ]}
      />
      {f.gate === "signin" && <SignInGate f={f} />}
      {f.gate === "loading" && (
        <output className="mt-16 block text-center text-cream/75">Checking your account…</output>
      )}
      {/* The impression step is part of the reading phase in the dots. */}
      {!f.gate && (
        <StepDots
          step={step === "impression" || step === "support" ? "processing" : step}
          order={f.config.stepOrder}
          labels={f.config.stepLabels}
        />
      )}

      {!f.gate && (
      <AnimatePresence mode="wait">
        {step === "category" && (
          <motion.div
            key="category"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="text-left"
          >
            <CategoryStep f={f} />
          </motion.div>
        )}

        {step === "form" && category && (
          <motion.div
            key="form"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
          >
            <FormStep f={f} category={category} />
          </motion.div>
        )}

        {step === "confirm" && category && (
          <motion.div
            key="confirm"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="text-left"
          >
            <ConfirmStep f={f} category={category} />
          </motion.div>
        )}

        {step === "impression" && drawnCards && category && (
          <motion.div
            key="impression"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="text-left"
          >
            <ImpressionStep f={f} drawnCards={drawnCards} />
          </motion.div>
        )}

        {step === "processing" && (
          <ProcessingStage
            key="processing"
            activeStep={processingLine}
            complete={processingComplete}
            streamedText={streamedText}
            drawnCards={drawnCards}
            support={support}
            question={f.question}
            wasReset={f.wasReset}
          />
        )}

        {step === "support" && (
          <motion.div
            key="support"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="text-left"
          >
            <SupportStep>
              <SupportPanel panel={support} tier="A" />
            </SupportStep>
          </motion.div>
        )}
      </AnimatePresence>
      )}
    </div>
  );
}
