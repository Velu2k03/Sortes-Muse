import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { followUpCost } from "@/lib/subscription-tiers";
import { importDbWithIsolatedStore } from "./local-db-test-store";

// Phase 6 (N7): appending a follow-up and spending its Oracle must be
// one atomic step — the cap is re-checked at append time and a failed
// append never spends a credit. These tests run against the local
// JSON branch only and skip when a Postgres URL is configured; the
// Postgres-branch concurrency cases live in db-postgres.test.ts.
// Each file gets its own temp store via importDbWithIsolatedStore
// (see that file): no static `@/lib/db` import here, because db.ts
// binds data/local-db.json from process.cwd() at import time, and a
// shared store across parallel vitest workers flakes. The real
// data/local-db.json is never touched.
const hasPostgres = Boolean(process.env.POSTGRES_URL || process.env.DATABASE_URL);

describe.skipIf(hasPostgres)("appendFollowUpWithSpend (local JSON branch)", () => {
  let cleanup: (() => Promise<void>) | null = null;
  let createUser: typeof import("@/lib/db").createUser;
  let addUserCredits: typeof import("@/lib/db").addUserCredits;
  let getUserById: typeof import("@/lib/db").getUserById;
  let saveReadingForUser: typeof import("@/lib/db").saveReadingForUser;
  let getReadingForUser: typeof import("@/lib/db").getReadingForUser;
  let appendFollowUpWithSpend: typeof import("@/lib/db").appendFollowUpWithSpend;

  beforeAll(async () => {
    const isolated = await importDbWithIsolatedStore();
    cleanup = isolated.cleanup;
    ({
      createUser,
      getUserById,
      saveReadingForUser,
      getReadingForUser,
      appendFollowUpWithSpend,
    } = isolated.db);
    // PR #175 P1: flag ON + a purchased balance with no 'conversion'
    // grant = an unconverted Oracle balance, which blocks paid spends
    // (covered in batch-d-db-local.test.ts). These cases test the
    // post-cutover append, so each funded user is converted first (at
    // a zero balance: the grant row only) and then funded in credits.
    addUserCredits = async (userId, n) => {
      await isolated.db.convertOraclesToCredits(userId, { flagFlippedAt: "2026-01-01T00:00:00.000Z" });
      return isolated.db.addUserCredits(userId, n);
    };
  });

  afterAll(async () => {
    await cleanup?.();
  });

  const followUp = (n: number) => ({ question: `q${n}`, answer: `a${n}`, free: n === 1 });

  it("appends and spends, and the stored reading holds the follow-up", async () => {
    const user = await createUser("followup-a@example.com");
    await addUserCredits(user.id, 2);
    await saveReadingForUser(user.id, { id: "r-a1", question: "q?" });
    const res = await appendFollowUpWithSpend(user.id, "r-a1", followUp(1), 1);
    expect(res.ok).toBe(true);
    expect(res.followUps).toHaveLength(1);
    expect((await getUserById(user.id))?.credits).toBe(1);
    const stored = (await getReadingForUser(user.id, "r-a1")) as { followUps?: unknown[] };
    expect(stored.followUps).toHaveLength(1);
  });

  it("a free follow-up appends without spending", async () => {
    const user = await createUser("followup-b@example.com");
    await saveReadingForUser(user.id, { id: "r-b1", question: "q?" });
    const res = await appendFollowUpWithSpend(user.id, "r-b1", followUp(1), 0);
    expect(res.ok).toBe(true);
    expect((await getUserById(user.id))?.credits).toBe(0);
  });

  it("refuses the 4th follow-up and spends nothing", async () => {
    const user = await createUser("followup-c@example.com");
    await addUserCredits(user.id, 5);
    await saveReadingForUser(user.id, { id: "r-c1", question: "q?" });
    for (let n = 1; n <= 3; n += 1) {
      expect((await appendFollowUpWithSpend(user.id, "r-c1", followUp(n), 1)).ok).toBe(true);
    }
    const res = await appendFollowUpWithSpend(user.id, "r-c1", followUp(4), 1);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("limit");
    expect((await getUserById(user.id))?.credits).toBe(2);
  });

  it("refuses when the balance is insufficient and spends nothing", async () => {
    const user = await createUser("followup-d@example.com");
    await saveReadingForUser(user.id, { id: "r-d1", question: "q?" });
    const res = await appendFollowUpWithSpend(user.id, "r-d1", followUp(1), 1);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("insufficient");
    expect((await getUserById(user.id))?.credits).toBe(0);
    const stored = (await getReadingForUser(user.id, "r-d1")) as { followUps?: unknown[] };
    expect(stored.followUps ?? []).toHaveLength(0);
  });

  it("returns not-found for an unknown reading", async () => {
    const user = await createUser("followup-e@example.com");
    await addUserCredits(user.id, 1);
    const res = await appendFollowUpWithSpend(user.id, "r-nope", followUp(1), 1);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("not-found");
    expect((await getUserById(user.id))?.credits).toBe(1);
  });

  it("Phase B (F4): first claimedFree append is free and second claimedFree append charges followUpCost()", async () => {
    const expectedFollowUpCost = followUpCost();
    const user = await createUser("followup-f4@example.com");
    await addUserCredits(user.id, expectedFollowUpCost - 1);
    await saveReadingForUser(user.id, { id: "r-f4", question: "q?" });

    const first = await appendFollowUpWithSpend(
      user.id,
      "r-f4",
      { question: "q1", answer: "a1", free: true },
      0,
      3,
      true
    );
    expect(first.ok).toBe(true);
    expect(first.free).toBe(true);
    expect((await getUserById(user.id))?.credits).toBe(expectedFollowUpCost - 1);

    // 49 credits (< 50 followUpCost) cannot slip through via the old hardcoded `effectiveCost = 1` bug.
    const underfunded = await appendFollowUpWithSpend(
      user.id,
      "r-f4",
      { question: "q2", answer: "a2", free: true },
      0,
      3,
      true
    );
    expect(underfunded.ok).toBe(false);
    expect(underfunded.reason).toBe("insufficient");

    await addUserCredits(user.id, 1);
    const callerObj = { question: "q2", answer: "a2", free: true };
    const second = await appendFollowUpWithSpend(
      user.id,
      "r-f4",
      callerObj,
      0,
      3,
      true
    );
    expect(second.ok).toBe(true);
    expect(second.free).toBe(false);
    expect((await getUserById(user.id))?.credits).toBe(0);
    expect(callerObj.free).toBe(true);

    const stored = (await getReadingForUser(user.id, "r-f4")) as {
      followUps?: Array<{ question: string; answer: string; free: boolean }>;
    };
    expect(stored.followUps).toHaveLength(2);
    expect(stored.followUps?.[0].free).toBe(true);
    expect(stored.followUps?.[1].free).toBe(false);
  });

  // Batch 1 (C2): a retry with the same attempt id replays the saved
  // follow-up: one row, one spend, replayed: true.
  it("replays an append with the same followUpId without appending or spending twice", async () => {
    const user = await createUser("followup-replay@example.com");
    await addUserCredits(user.id, 2);
    await saveReadingForUser(user.id, { id: "r-replay", question: "q?" });
    const attemptId = "11111111-2222-3333-4444-555555555555";

    const first = await appendFollowUpWithSpend(
      user.id,
      "r-replay",
      { question: "q1", answer: "a1", free: false },
      1,
      3,
      false,
      attemptId
    );
    expect(first.ok).toBe(true);
    expect((await getUserById(user.id))?.credits).toBe(1);

    const retry = await appendFollowUpWithSpend(
      user.id,
      "r-replay",
      { question: "q1", answer: "a1-regenerated", free: false },
      1,
      3,
      false,
      attemptId
    );
    expect(retry.ok).toBe(true);
    expect(retry.replayed).toBe(true);
    expect(retry.followUps).toHaveLength(1);
    expect((await getUserById(user.id))?.credits).toBe(1);

    const stored = (await getReadingForUser(user.id, "r-replay")) as {
      followUps?: Array<{ question: string; answer: string; id?: string }>;
    };
    expect(stored.followUps).toHaveLength(1);
    expect(stored.followUps?.[0].answer).toBe("a1");
    expect(stored.followUps?.[0].id).toBe(attemptId);
  });

  // Batch 1 (C2, review finding 8): the attempt id is bound to the
  // question. The same id with a different question is a mismatch,
  // not a replay, and spends nothing.
  it("a retry with the same followUpId but a different question is a mismatch", async () => {
    const user = await createUser("followup-mismatch@example.com");
    await addUserCredits(user.id, 2);
    await saveReadingForUser(user.id, { id: "r-mismatch", question: "q?" });
    const attemptId = "11111111-2222-3333-4444-555555555555";
    const first = await appendFollowUpWithSpend(
      user.id,
      "r-mismatch",
      { question: "q1", answer: "a1", free: false },
      1,
      3,
      false,
      attemptId
    );
    expect(first.ok).toBe(true);
    const retry = await appendFollowUpWithSpend(
      user.id,
      "r-mismatch",
      { question: "q2", answer: "a2", free: false },
      1,
      3,
      false,
      attemptId
    );
    expect(retry.ok).toBe(false);
    expect(retry.reason).toBe("mismatch");
    expect((await getUserById(user.id))?.credits).toBe(1);
    const stored = (await getReadingForUser(user.id, "r-mismatch")) as {
      followUps?: Array<{ question: string }>;
    };
    expect(stored.followUps).toHaveLength(1);
  });
});
