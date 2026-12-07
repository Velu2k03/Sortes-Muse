import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/db", () => ({
  getUserById: vi.fn(),
  isSpendBlockedPendingConversion: vi.fn(async () => false),
  hasUsedFreeReading: vi.fn(),
  saveReadingWithSpend: vi.fn(),
  getReadingForUser: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getSession: vi.fn(), guestFreeUsed: vi.fn(), setGuestFreeUsed: vi.fn() }));
vi.mock("@/lib/output-validation", async (orig) => ({
  ...(await orig<typeof import("@/lib/output-validation")>()),
  validateReadingText: () => true,
}));

import { POST } from "@/app/api/reading/generate/route";
import { CARDS } from "@/lib/cards";
import { SPREADS } from "@/lib/tarot";
import { openRouterStreamResponse, readRouteSse } from "@/lib/__tests__/sse-helpers";
import { getReadingForUser, getUserById, hasUsedFreeReading, saveReadingWithSpend } from "@/lib/db";
import { getSession } from "@/lib/auth";

const CELTIC_CARDS = SPREADS.find((s) => s.slug === "celtic-cross")!.positions.map((pos, i) => ({
  cardId: CARDS[i].id,
  reversed: false,
  position: pos.label,
  positionKey: pos.key,
  name: CARDS[i].name,
}));

const ID = "6f1c2d3e-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
function req(readingId: unknown, ip: string): NextRequest {
  return new NextRequest("http://localhost/api/reading/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({
      spreadSlug: "celtic-cross",
      readingId,
      cards: CELTIC_CARDS,
      intake: { category: "general", categoryName: "General", firstName: "friend", answers: {}, story: "A story.", question: "What next?" },
    }),
  });
}

// Point 1: a retry with the same readingId after a committed save is a replay.
describe("POST /api/reading/generate — idempotent readingId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.OPENROUTER_API_KEY = "test-key";
    vi.mocked(getSession).mockResolvedValue({ userId: "u1", email: "a@b.co" });
    vi.mocked(hasUsedFreeReading).mockResolvedValue(true);
    vi.mocked(getUserById).mockResolvedValue({ id: "u1", email: "a@b.co", credits: 300, created_at: "x" });
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENROUTER_API_KEY;
  });

  it("rejects a non-UUID readingId with 400", async () => {
    const res = await POST(req("not-a-uuid", "10.7.0.1"));
    expect(res.status).toBe(400);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("returns the saved reading with no model call and no spend", async () => {
    const prior = { id: ID, interpretation: "saved text", model: "m:free", free: false };
    vi.mocked(getReadingForUser).mockResolvedValue(prior);
    const res = await POST(req(ID, "10.7.0.2"));
    expect(res.status).toBe(200);
    const { done: data } = await readRouteSse(res);
    expect(data?.reading).toEqual(prior);
    expect(data?.interpretation).toBe("saved text");
    expect(data?.credits).toBe(300);
    expect(getReadingForUser).toHaveBeenCalledWith("u1", ID);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(saveReadingWithSpend).not.toHaveBeenCalled();
  });

  it("uses the client id as the row id when nothing is saved yet", async () => {
    vi.mocked(getReadingForUser).mockResolvedValue(null);
    vi.mocked(saveReadingWithSpend).mockResolvedValue({ ok: false, free: false });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => openRouterStreamResponse("Body.", "t/m:free"))
    );
    // Read the stream: the save happens inside its async start, so
    // awaiting POST alone does not wait for it. The mocked save
    // returns ok:false, so the stream ends with a 402 `error` event,
    // not `done`; the test only cares that the save was called with
    // the client id as the row id.
    const { error } = await readRouteSse(await POST(req(ID, "10.7.0.3")));
    expect(error?.status).toBe(402);
    const saved = vi.mocked(saveReadingWithSpend).mock.calls[0];
    expect(saved[1].id).toBe(ID);
  });

  // Round 3 item 3: an id that belongs to another user is a 409, not a 402/500.
  it("returns 409 (not 402/500) when the id belongs to another user", async () => {
    vi.mocked(getReadingForUser).mockResolvedValue(null);
    vi.mocked(saveReadingWithSpend).mockResolvedValue({ ok: false, free: false, conflict: true });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => openRouterStreamResponse("Body.", "t/m:free"))
    );
    const res = await POST(req(ID, "10.7.0.4"));
    expect(res.status).toBe(200);
    const { done, error } = await readRouteSse(res);
    expect(done).toBeNull();
    expect(error?.status).toBe(409);
    expect(error?.error).toContain("No credits were spent");
  });
});
