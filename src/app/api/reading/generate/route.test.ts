import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/db", () => ({
  getUserById: vi.fn(),
  isSpendBlockedPendingConversion: vi.fn(async () => false),
  hasUsedFreeReading: vi.fn(),
  saveReadingWithSpend: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(),
  guestFreeUsed: vi.fn(),
  setGuestFreeUsed: vi.fn(),
}));

import { POST, validateReading } from "@/app/api/reading/generate/route";
import { CARDS } from "@/lib/cards";
import { getUserById, hasUsedFreeReading, saveReadingWithSpend } from "@/lib/db";
import { getSession, guestFreeUsed, setGuestFreeUsed } from "@/lib/auth";
import { RATE_LIMITS, resetRateLimits, ipLimitKey, isRateLimited, recordRateLimit } from "@/lib/rateLimit";
import { SPREADS } from "@/lib/tarot";
import { openRouterStreamResponse, readRouteSse } from "@/lib/__tests__/sse-helpers";

const mockedGetUserById = vi.mocked(getUserById);
const mockedSave = vi.mocked(saveReadingWithSpend);
const mockedHasUsedFree = vi.mocked(hasUsedFreeReading);
const mockedGetSession = vi.mocked(getSession);
const mockedGuestUsed = vi.mocked(guestFreeUsed);
const mockedSetGuestUsed = vi.mocked(setGuestFreeUsed);

// A valid reading under the Phase E validator: 300-600 words, names
// every drawn card, echoes the question ("What should I focus on
// next?"), asks one reflection question, and names one practical step.
const READING_TEXT = [
  "Dear friend, your question about what to focus on next sits at the heart of this reading, and the cards answer it together rather than one by one.",
  "The Fool opens the draw with a reminder that a beginning does not need a map, only a willing first step and an honest look at what you carry. The road ahead is not asking you to have it all worked out. It is asking you to notice which direction your attention keeps returning to, and to trust that return as information rather than restlessness.",
  "The Magician follows with focus and craft, showing that the tools you need are already in your hands and that the work now is choosing where to aim them. This is the card of gathering what is scattered and putting it to use. Your next step is smaller than the decision you are afraid of, and the Magician insists that the small step counts as real progress, not as a rehearsal for it.",
  "The High Priestess closes the core triad with quiet counsel: some answers arrive by waiting and listening, not by pushing, and your own attention is the most reliable guide you have. Alongside her, The Empress reminds you to tend what is already growing, while The Emperor asks for steady boundaries and simple daily structure so your energy is not spent everywhere at once.",
  "What stands out for your question is the movement from openness through skill to stillness, a sequence that asks you to begin, to shape, and then to listen before you judge the result. The tension in this draw is between starting before you feel ready and waiting until the picture is complete, and both cards are right in their own season.",
  "What you may be overlooking is how much of the next step is already in your hands. One practical step you could take this week is to choose a single small task from the change you are weighing and finish it before Friday, then notice what that finished task teaches you about the larger choice. What would change if you treated the next step as an experiment instead of a verdict?",
].join(" ");

function req(body: unknown, ip: string): NextRequest {
  return new NextRequest("http://localhost/api/reading/generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

function body(spreadSlug: string, category?: string) {
  const spread = SPREADS.find((s) => s.slug === spreadSlug);
  const cards = spread
    ? spread.positions.map((pos, i) => ({
        cardId: CARDS[i].id,
        reversed: false,
        position: pos.label,
        positionKey: pos.key,
        name: CARDS[i].name,
      }))
    : [
        { cardId: "major-00", reversed: false, position: "Past", positionKey: "past", name: "The Fool" },
        { cardId: "major-01", reversed: false, position: "Present", positionKey: "present", name: "The Magician" },
        { cardId: "major-02", reversed: false, position: "Future", positionKey: "future", name: "The High Priestess" },
      ];
  const resolvedCategory =
    category ??
    (spreadSlug === "love-insight" ? "love" : spreadSlug === "career-path" ? "career" : "general");
  const categoryNames: Record<string, string> = {
    general: "General",
    love: "Love and Relationships",
    career: "Career and Work",
    finances: "Finances and Money",
  };
  return {
    spreadSlug,
    cards,
    intake: {
      category: resolvedCategory,
      categoryName: categoryNames[resolvedCategory] ?? "General",
      firstName: "friend",
      answers: {},
      story: "I am at a crossroads and want clarity on my next step.",
      question: "What should I focus on next?",
    },
  };
}

describe("POST /api/reading/generate — no provider key (Phase 6 AI fallback)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Deliberately NO OPENROUTER_API_KEY: this is the production
    // misconfiguration case. The route must fail honestly (503) and
    // deterministically, never call the provider, and never spend.
    delete process.env.OPENROUTER_API_KEY;
    mockedGetUserById.mockResolvedValue({
      id: "u1",
      email: "a@b.co",
      credits: 500,
      created_at: "2026-11-05T00:00:00Z",
    });
    mockedHasUsedFree.mockResolvedValue(false);
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns 503 with fallback:true, calls no model, spends nothing", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    const res = await POST(req(body("quick-insight"), "10.0.0.9"));
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.fallback).toBe(true);
    expect(data.error).toContain("No credits were spent");
    expect(data.interpretation).toBeUndefined();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockedSave).not.toHaveBeenCalled();
  });

  it("is deterministic: two identical calls return the same body", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    const a = await POST(req(body("quick-insight"), "10.0.0.9"));
    const b = await POST(req(body("quick-insight"), "10.0.0.9"));
    expect(a.status).toBe(b.status);
    expect(await a.json()).toEqual(await b.json());
  });
});

describe("POST /api/reading/generate — first free Quick Insight", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    process.env.OPENROUTER_API_KEY = "test-key";
    mockedGetUserById.mockResolvedValue({
      id: "u1",
      email: "a@b.co",
      credits: 500,
      created_at: "2026-11-05T00:00:00Z",
    });
    mockedHasUsedFree.mockResolvedValue(false);
    mockedGuestUsed.mockResolvedValue(false);
    mockedSave.mockImplementation(async (_u, _r, tryFree) => ({ ok: true, free: tryFree }));
    vi.stubGlobal(
      "fetch",
      // A fresh Response per call: a body can only be consumed once,
      // and some tests make several successful POSTs in one run.
      vi.fn().mockImplementation(async () =>
        openRouterStreamResponse(READING_TEXT, "nvidia/nemotron-3-ultra-550b-a55b:free")
      )
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
  });

  it("does not charge a signed-in first-timer for Quick Insight, and marks the free use", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    const res = await POST(req(body("quick-insight"), "10.0.0.1"));
    expect(res.status).toBe(200);
    const { done: data } = await readRouteSse(res);
    expect(data?.free).toBe(true);
    expect(data?.interpretation).toContain("The Fool");
    expect(mockedSave).toHaveBeenCalledWith("u1", expect.objectContaining({ interpretation: expect.stringContaining("The Fool") }), true, undefined, 100);
  });

  it("charges a signed-in user on the second Quick Insight", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(true);
    const res = await POST(req(body("quick-insight"), "10.0.0.2"));
    expect(res.status).toBe(200);
    expect((await readRouteSse(res)).done?.free).toBe(false);
    expect(mockedSave).toHaveBeenCalledWith("u1", expect.objectContaining({ interpretation: expect.stringContaining("The Fool") }), false, undefined, 100);
  });

  // Phase B (R7): the free claim is atomic. When a concurrent
  // request claims the free use first, this request spends one
  // Oracle instead of serving a second free reading, and the
  // response reports free: false because the reading was paid for.
  it("spends when the free claim loses the race (mark returns false)", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedSave.mockResolvedValue({ ok: true, free: false });
    const res = await POST(req(body("quick-insight"), "10.0.0.5"));
    expect(res.status).toBe(200);
    const { done: data } = await readRouteSse(res);
    expect(data?.free).toBe(false);
    expect(data?.interpretation).toContain("The Fool");
    expect(mockedSave).toHaveBeenCalledWith("u1", expect.objectContaining({ interpretation: expect.stringContaining("The Fool") }), true, undefined, 100);
  });

  it("returns 402 when the lost-race spend cannot be covered", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedSave.mockResolvedValue({ ok: false, free: false });
    const res = await POST(req(body("quick-insight"), "10.0.0.6"));
    expect(res.status).toBe(200);
    const { done, error } = await readRouteSse(res);
    expect(done).toBeNull();
    expect(error?.status).toBe(402);
    expect(error?.error).toContain("No credits were spent");
  });

  // Phase 6B regression: the response used to reuse the pre-check
  // user (read before generation and the spend), so a paid reading
  // reported a balance 1 higher than the real post-spend balance.
  // The route must re-fetch after the spend.
  it("reports the post-spend balance, not the pre-check balance", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(true);
    mockedGetUserById
      .mockResolvedValueOnce({
        id: "u1",
        email: "a@b.co",
        credits: 500,
        created_at: "2026-11-05T00:00:00Z",
      })
      .mockResolvedValueOnce({
        id: "u1",
        email: "a@b.co",
        credits: 400,
        created_at: "2026-11-05T00:00:00Z",
      });
    const res = await POST(req(body("quick-insight"), "10.0.0.4"));
    expect(res.status).toBe(200);
    expect((await readRouteSse(res)).done?.credits).toBe(400);
  });

  it("blocks the second Quick Insight with 402 when the balance cannot cover it", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(true);
    mockedSave.mockResolvedValue({ ok: false, free: false });
    const res = await POST(req(body("quick-insight"), "10.0.0.3"));
    expect(res.status).toBe(200);
    const { done, error } = await readRouteSse(res);
    expect(done).toBeNull();
    expect(error?.status).toBe(402);
    expect(error?.error).toContain("No credits were spent");
  });

  // Phase 6 (N5): the 402 above used to come AFTER a full model call.
  // With a 0 balance the route must refuse before calling the model.
  it("returns 402 before any model call when the balance is 0", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(true);
    mockedGetUserById.mockResolvedValue({
      id: "u1",
      email: "a@b.co",
      credits: 0,
      created_at: "2026-11-05T00:00:00Z",
    });
    const res = await POST(req(body("quick-insight"), "10.0.0.7"));
    expect(res.status).toBe(402);
    expect((await res.json()).error).toContain("No credits were spent");
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mockedSave).not.toHaveBeenCalled();
  });

  it("charges a signed-in first-timer on other spreads: free is Quick Insight only", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    const res = await POST(req(body("past-present-future"), "10.0.0.4"));
    expect(res.status).toBe(200);
    expect((await readRouteSse(res)).done?.free).toBe(false);
    // Credit cutover: a 3-card spread costs 200 credits.
    expect(mockedSave).toHaveBeenCalledWith("u1", expect.objectContaining({ interpretation: expect.stringContaining("The Fool") }), false, undefined, 200);
  });

  // Batch 2b: the route streams, so it cannot set the guest-free
  // cookie (its headers are sent before the generation finishes).
  // The client calls POST /api/auth/guest-free-used after `done`.
  // The route returns free:true and must NOT set the cookie itself.
  it("serves a guest's first Quick Insight free; the cookie is set by the client confirm call, not the route", async () => {
    mockedGetSession.mockResolvedValue(null);
    const res = await POST(req(body("quick-insight"), "10.0.0.5"));
    expect(res.status).toBe(200);
    expect((await readRouteSse(res)).done?.free).toBe(true);
    expect(mockedSave).not.toHaveBeenCalled();
    expect(mockedSetGuestUsed).not.toHaveBeenCalled();
  });

  // Item 1 regression: before the fix a guest got a full AI generation
  // for ANY spread (and a repeat Quick Insight) for free. Fails on
  // pre-fix main (200); now 401 before any model call.
  it.each(["past-present-future", "celtic-cross", "love-insight"])(
    "refuses a cookie-less guest on %s with 401 and no model call",
    async (slug) => {
      mockedGetSession.mockResolvedValue(null);
      const res = await POST(req(body(slug), "10.0.0.8"));
      expect(res.status).toBe(401);
      expect(globalThis.fetch).not.toHaveBeenCalled();
      expect((await res.json()).interpretation).toBeUndefined();
    }
  );

  it("refuses a guest whose free Quick Insight cookie is already used (401)", async () => {
    mockedGetSession.mockResolvedValue(null);
    mockedGuestUsed.mockResolvedValue(true);
    const res = await POST(req(body("quick-insight"), "10.0.0.9"));
    expect(res.status).toBe(401);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // Point 4: the per-IP cap is checked before the model call and recorded
  // only after a successful generation. The bucket is seeded directly
  // because the hourly aiGenerateIp budget (20) would stop a 50-request loop.
  it("caps cookie-less guest Quick Insights per IP at 50: the request after the cap is 401 with no model call", async () => {
    expect(RATE_LIMITS.guestFreeIp.max).toBe(50);
    mockedGetSession.mockResolvedValue(null);
    const ip = "10.7.7.7";
    const key = ipLimitKey("guest-free", ip);
    for (let i = 0; i < RATE_LIMITS.guestFreeIp.max - 1; i++) await recordRateLimit(key, RATE_LIMITS.guestFreeIp);
    // 49 used: the 50th still succeeds (a cap of 5 would already refuse).
    // Read the stream so the rate-limit record (after generation,
    // inside the stream) has landed before the isRateLimited checks.
    const fiftieth = await POST(req(body("quick-insight"), ip));
    expect(fiftieth.status).toBe(200);
    expect((await readRouteSse(fiftieth)).done).not.toBeNull();
    const fetchCalls = vi.mocked(globalThis.fetch).mock.calls.length;
    const denied = await POST(req(body("quick-insight"), ip));
    expect(denied.status).toBe(401);
    expect((await denied.json()).error).toContain("Sign in to continue");
    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(fetchCalls);
    // A different IP is unaffected, and a signed-in user from the capped IP is not capped.
    const otherIp = await POST(req(body("quick-insight"), "10.7.7.8"));
    expect(otherIp.status).toBe(200);
    expect((await readRouteSse(otherIp)).done).not.toBeNull();
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(true);
    const signedIn = await POST(req(body("quick-insight"), ip));
    expect(signedIn.status).toBe(200);
    expect((await readRouteSse(signedIn)).done).not.toBeNull();
  });

  it("a failed generation does not consume a guest IP slot; a successful one consumes exactly one", async () => {
    mockedGetSession.mockResolvedValue(null);
    const ip = "10.7.7.20";
    const rule = RATE_LIMITS.guestFreeIp;
    const key = ipLimitKey("guest-free", ip);
    // Fill to max-1, then fail more times than the one slot left.
    for (let i = 0; i < rule.max - 1; i++) await recordRateLimit(key, rule);
    vi.mocked(globalThis.fetch).mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as Response);
    for (let i = 0; i < 3; i++) {
      const failed = await POST(req(body("quick-insight"), ip));
      expect(failed.status).toBe(200);
      expect((await readRouteSse(failed)).error?.status).toBe(503);
    }
    expect(await isRateLimited(key, rule)).toBe(false);
    // Success now still works and takes the last slot.
    vi.mocked(globalThis.fetch).mockImplementation(async () =>
      openRouterStreamResponse(READING_TEXT, "nvidia/nemotron-3-ultra-550b-a55b:free")
    );
    const okRes = await POST(req(body("quick-insight"), ip));
    expect(okRes.status).toBe(200);
    expect((await readRouteSse(okRes)).done).not.toBeNull();
    expect(await isRateLimited(key, rule)).toBe(true);
  });

  // Batch D (B1), regression guard (the code was already right): a
  // signed-in user's first-ever Celtic Cross is NOT free. serverFree
  // requires isQuickInsight, so the route asks for a spend (tryFree=false)
  // and never touches the free grant.
  it("signed-in first-ever Celtic Cross spends 1: route calls save with tryFree=false", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(false);
    const res = await POST(req(body("celtic-cross"), "10.0.0.13"));
    expect(res.status).toBe(200);
    expect((await readRouteSse(res)).done?.free).toBe(false);
    expect(mockedSave).toHaveBeenCalledTimes(1);
    expect(mockedSave.mock.calls[0][2]).toBe(false);
    expect(mockedSave.mock.calls[0][1]).toEqual(expect.objectContaining({ free: false }));
  });

  // Item 1: claimFree in the body is no longer read at all.
  it("ignores claimFree from the body: claimFree:true does not unlock other spreads", async () => {
    mockedGetSession.mockResolvedValue(null);
    const res = await POST(req({ ...body("celtic-cross"), claimFree: true }, "10.0.0.10"));
    expect(res.status).toBe(401);
  });

  // Item 3: the reading row is written by the server with the spend.
  it("signed-in: returns the server-saved reading (same id) so the tab can close safely", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(true);
    const res = await POST(req(body("quick-insight"), "10.0.0.11"));
    const { done: data } = await readRouteSse(res);
    expect(mockedSave).toHaveBeenCalledTimes(1);
    const saved = mockedSave.mock.calls[0][1] as unknown as { id: string; interpretation: string };
    expect((data?.reading as { id: string } | undefined)?.id).toBe(saved.id);
    expect(saved.interpretation).toBe(data?.interpretation);
  });

  it("signed-in: writes nothing and returns 402 when the transaction finds no credit", async () => {
    mockedGetSession.mockResolvedValue({ userId: "u1", email: "a@b.co" });
    mockedHasUsedFree.mockResolvedValue(true);
    mockedSave.mockResolvedValue({ ok: false, free: false });
    const res = await POST(req(body("quick-insight"), "10.0.0.12"));
    expect(res.status).toBe(200);
    const { done, error } = await readRouteSse(res);
    expect(done).toBeNull();
    expect(error?.status).toBe(402);
    expect(error?.error).toContain("No credits were spent");
  });
});

describe("POST /api/reading/generate — input validation (Phase 2, 2.4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPENROUTER_API_KEY = "test-key";
    mockedGetSession.mockResolvedValue(null);
    mockedGuestUsed.mockResolvedValue(false);
    vi.stubGlobal(
      "fetch",
      // A fresh Response per call: a body can only be consumed once,
      // and some tests make several successful POSTs in one run.
      vi.fn().mockImplementation(async () =>
        openRouterStreamResponse(READING_TEXT, "nvidia/nemotron-3-ultra-550b-a55b:free")
      )
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
  });

  it("rejects a story over 2000 characters with 400", async () => {
    const b = body("quick-insight");
    b.intake.story = "x".repeat(2001);
    const res = await POST(req(b, "10.0.1.1"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("2000");
  });

  it("rejects a question over 300 characters with 400", async () => {
    const b = body("quick-insight");
    b.intake.question = "x".repeat(301);
    const res = await POST(req(b, "10.0.1.2"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("300");
  });

  it("accepts a story at exactly 2000 characters", async () => {
    const b = body("quick-insight");
    b.intake.story = "x".repeat(2000);
    const res = await POST(req(b, "10.0.1.3"));
    expect(res.status).toBe(200);
  });

  // Batch 3b (CodeRabbit review): the story is optional, so the
  // question-only flow must not 400. An empty or missing story is
  // accepted and treated as "none provided" in the prompt.
  it("accepts an empty story (question-only flow)", async () => {
    const b = body("quick-insight");
    b.intake.story = "";
    const res = await POST(req(b, "10.0.1.5"));
    expect(res.status).toBe(200);
  });

  it("accepts a missing story (question-only flow)", async () => {
    const b = body("quick-insight");
    delete (b.intake as Record<string, unknown>).story;
    const res = await POST(req(b, "10.0.1.6"));
    expect(res.status).toBe(200);
  });

  it("rejects more than 20 cards with 400", async () => {
    const b = body("quick-insight");
    b.cards = Array.from({ length: 21 }, (_, i) => ({
      cardId: "major-00",
      reversed: false,
      position: `Card ${i}`,
      positionKey: `c${i}`,
      name: "The Fool",
    }));
    const res = await POST(req(b, "10.0.1.4"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("20");
  });

  it("rejects an unknown spreadSlug with 400 before auth or model calls", async () => {
    const res = await POST(req(body("three-card"), "10.0.1.7"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Unknown or missing spreadSlug");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects card-count spoofing (3 cards under quick-insight or 1 card under celtic-cross) with 400", async () => {
    const spoofQuick = { ...body("quick-insight"), cards: body("past-present-future").cards };
    const res1 = await POST(req(spoofQuick, "10.0.1.8"));
    expect(res1.status).toBe(400);
    expect((await res1.json()).error).toContain("requires exactly 1 card");

    const spoofCross = { ...body("celtic-cross"), cards: body("quick-insight").cards };
    const res2 = await POST(req(spoofCross, "10.0.1.9"));
    expect(res2.status).toBe(400);
    expect((await res2.json()).error).toContain("requires exactly 10 cards");
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("rejects mismatched card position labels with 400", async () => {
    const b = body("quick-insight");
    b.cards[0].position = "Present";
    const res = await POST(req(b, "10.0.1.10"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Drawn cards do not match spread positions");
  });

  it("rejects disallowed life-area categories on quick-insight or topic-locked spreads with 400", async () => {
    const res1 = await POST(req(body("quick-insight", "love"), "10.0.1.11"));
    expect(res1.status).toBe(400);
    expect((await res1.json()).error).toContain("not valid for spread");

    const res2 = await POST(req(body("love-insight", "finances"), "10.0.1.12"));
    expect(res2.status).toBe(400);
    expect((await res2.json()).error).toContain("not valid for spread");
  });
});

// Phase E (item 1): the automated swap test. A fixed interpretation
// with its card names swapped for cards not in the draw must fail
// validation, so a prompt change that breaks grounding is caught by
// the suite instead of reaching a paying user. It runs on every
// prompt change because it lives in this route's suite.
describe("validateReading — swap test", () => {
  const cards = [
    { cardId: "major-00", reversed: false, position: "Present", name: "The Fool" },
    { cardId: "major-01", reversed: false, position: "Challenge", name: "The Magician" },
    { cardId: "major-02", reversed: false, position: "Outcome", name: "The High Priestess" },
  ];
  const question = "What should I focus on next?";

  it("accepts the fixed interpretation as written", () => {
    expect(validateReading(READING_TEXT, cards, question)).toBe(true);
  });

  it("rejects the same interpretation with every card name swapped", () => {
    const swapped = READING_TEXT.replaceAll("The Fool", "The Tower")
      .replaceAll("The Magician", "Death")
      .replaceAll("The High Priestess", "The Devil");
    expect(validateReading(swapped, cards, question)).toBe(false);
  });
});
