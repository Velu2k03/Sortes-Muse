import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Interpretation } from "@/app/reading/[id]/ReadingSections";
import { CARDS } from "@/lib/cards";
import { validateStructuredReadingText } from "@/lib/output-validation";
import { parseStructuredReading } from "@/lib/question-reading-parser";
import { parseReading } from "@/lib/readingMarkdown";
import { drawCardsForQuestions, validateSpreadDraw } from "@/lib/spread-intake";
import { readingCostForSpreadCards } from "@/lib/subscription-tiers";
import { getSpread } from "@/lib/tarot";
import type { DrawnCard, Reading } from "@/lib/types";
import { deriveBirthContext } from "@/lib/zodiac";

const DAISY_EVELYN_TEXT = `## Love and Relationships · Daisy Barte & Evelyn Ann Jordan (Bebiii)

### 1. Question: Magkakaayos pa ba kayo ng person mo?
**Cards:** Temperance + Two of Cups

Kailangan muna ni Evelyn ng panahon at tahimik na espasyo dahil sa sunod-sunod na pinagdaraanan niya sa pamilya, at dito pumapasok ang Temperance bilang paalala ng mahinahon na paghilom. Kasabay nito, ipinapakita ng Two of Cups na buhay pa rin ang malalim na pagmamahalan at bukas ang daan sa pag-aayos ninyong dalawa.

**Overall Message:** Bukas pa ang pagkakataon na magkaayos kayo at maibalik ang closeness ninyo, basta manggagaling din kay Evelyn ang kusa na ayusin ang relasyon. Huwag ikaw lang palagi ang umiintindi at lumalaban. Karapat-dapat ka ring piliin at panindigan.

### 2. Question: Matitigil ba ang connection ni Evelyn sa third party na dahilan ng pagiging distant niya sa akin?
**Cards:** Eight of Cups + Seven of Swords

Nakikita sa Eight of Cups ang unti-unting paglayo sa isang koneksiyong mababaw at walang tunay na kapayapaan, kaya darating ang punto na mapapagod din siya sa ganitong sitwasyon. Sa Seven of Swords naman lumalabas ang pagtatago at hindi tapat na pakikitungo na direktang sumisira sa tiwala mo sa kanya.

**Overall Message:** Mapuputol lang ang ugnayan nila kapag malinaw mong hiningi ang katapatan at hindi mo na tinanggap ang paulit-ulit na pagtatago. Huwag mong hayaang mailagay ka ulit sa posisyong kailangan mong makipag-agawan sa atensiyon ni Bebiii.

### 3. Question: Magsisisi ba si Evelyn sa mga ginagawa niya sa likod ko?
**Cards:** Five of Cups + Justice

Mabigat ang dala ng Five of Cups kapag humupa na ang gulo at naramdaman niya kung gaano kalaki ang nawala sa tiwala mo. Kasunod nito ang Justice, na nagsasabing haharapin niya nang buo ang bunga ng sarili niyang mga desisyon.

**Overall Message:** Mararamdaman niya ang panghihinayang kapag nakita niya ang epekto ng paglayo ng loob mo, ngunit ang tunay na pagsisisi ay hindi natatapos sa sorry. Kailangan itong makita sa gawa, malinaw na hangganan, at paninindigan.

### 4. Question: Babalik pa ba sa akin ang person ko (Bebiii)?
**Cards:** Six of Cups + Wheel of Fortune

Hinahanap-hanap sa Six of Cups ang pamilyar na alaga at mahabang pinagsamahan ninyo sa loob ng halos dalawang taon. Sa pag-ikot ng Wheel of Fortune, magbubukas ulit ang pagkakataong magtagpo ang landas ninyo kapag humupa ang kasalukuyang distansiya.

**Overall Message:** Malaki ang tsansang bumalik si Evelyn at hanapin muli ang suporta mo, ngunit bago mo siya tanggapin ulit, siguraduhing tapos na ang lumang on-off cycle. Mahal mo siya, kaya mahalaga ring maramdaman mong ikaw naman ang pinipili araw-araw.`;

function findCardIdByName(name: string): string {
  const hit = CARDS.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (!hit) throw new Error(`Card not found: ${name}`);
  return hit.id;
}

const DAISY_CARDS: DrawnCard[] = [
  { cardId: findCardIdByName("Temperance"), reversed: false, position: "Question 1 · Card 1", positionKey: "q1-1" },
  { cardId: findCardIdByName("Two of Cups"), reversed: false, position: "Question 1 · Card 2", positionKey: "q1-2" },
  { cardId: findCardIdByName("Eight of Cups"), reversed: false, position: "Question 2 · Card 1", positionKey: "q2-1" },
  { cardId: findCardIdByName("Seven of Swords"), reversed: false, position: "Question 2 · Card 2", positionKey: "q2-2" },
  { cardId: findCardIdByName("Five of Cups"), reversed: false, position: "Question 3 · Card 1", positionKey: "q3-1" },
  { cardId: findCardIdByName("Justice"), reversed: false, position: "Question 3 · Card 2", positionKey: "q3-2" },
  { cardId: findCardIdByName("Six of Cups"), reversed: false, position: "Question 4 · Card 1", positionKey: "q4-1" },
  { cardId: findCardIdByName("Wheel of Fortune"), reversed: false, position: "Question 4 · Card 2", positionKey: "q4-2" },
];

describe("deriveBirthContext (on-device zodiac + age)", () => {
  const refDate = new Date("2026-12-07T00:00:00Z");

  it("derives Sagittarius and age 41 for Dec 18, 1984 before Dec 18 birthday", () => {
    expect(deriveBirthContext("1984-12-18", refDate)).toEqual({
      sunSign: "Sagittarius",
      age: 41,
    });
  });

  it("derives Aquarius and age 46 for Jan 21, 1980", () => {
    expect(deriveBirthContext("1980-01-21", refDate)).toEqual({
      sunSign: "Aquarius",
      age: 46,
    });
  });

  it("rejects malformed or impossible calendar dates", () => {
    expect(deriveBirthContext("1985-02-29", refDate)).toBeNull();
    expect(deriveBirthContext("not-a-date", refDate)).toBeNull();
  });
});

describe("Deep Reading pricing & multi-question card draws", () => {
  it("prices deep-reading at 300 credits via readingCostForSpreadCards(8)", () => {
    const deep = getSpread("deep-reading");
    expect(deep.cards).toBe(8);
    expect(readingCostForSpreadCards(deep.cards)).toBe(300);
  });

  it("draws 3 cards for 1 question and 4 paired cards for 2 questions on a 200c spread", () => {
    const love = getSpread("love-insight");
    const singleQ = drawCardsForQuestions(love, 0);
    expect(singleQ).toHaveLength(3);
    expect(validateSpreadDraw("love-insight", singleQ, "love", []).ok).toBe(true);

    const twoQ = drawCardsForQuestions(love, 1);
    expect(twoQ).toHaveLength(4);
    expect(twoQ.map((c) => c.position)).toEqual([
      "Question 1 · Card 1",
      "Question 1 · Card 2",
      "Question 2 · Card 1",
      "Question 2 · Card 2",
    ]);
    expect(validateSpreadDraw("love-insight", twoQ, "love", ["Will she reach out?"]).ok).toBe(true);
    // 200c spread rejects a 2nd additional question (3 total).
    expect(
      validateSpreadDraw("love-insight", drawCardsForQuestions(love, 2), "love", ["Q2?", "Q3?"]).ok
    ).toBe(false);
  });

  it("draws 2 cards per question (up to 4 questions / 8 cards) on deep-reading", () => {
    const deep = getSpread("deep-reading");
    for (const extraCount of [0, 1, 2, 3]) {
      const drawn = drawCardsForQuestions(deep, extraCount);
      expect(drawn).toHaveLength((1 + extraCount) * 2);
      const extras = Array.from({ length: extraCount }, (_, i) => `Extra ${i + 1}?`);
      expect(validateSpreadDraw("deep-reading", drawn, "love", extras).ok).toBe(true);
    }
    expect(
      validateSpreadDraw("deep-reading", drawCardsForQuestions(deep, 4), "love", ["1?", "2?", "3?", "4?"]).ok
    ).toBe(false);
  });
});

describe("parseReading mid-block headings & parseStructuredReading", () => {
  it("parses ### headings even when not preceded by a blank line", () => {
    const blocks = parseReading("Opening line\n### Next heading\nBody paragraph");
    expect(blocks.some((b) => b.heading && b.words.map((w) => w.text).join(" ") === "Next heading")).toBe(true);
  });

  it("parses the 4-question Daisy & Evelyn Taglish reading and pairs each question's 2 cards", () => {
    const parsed = parseStructuredReading(DAISY_EVELYN_TEXT, DAISY_CARDS);
    expect(parsed).not.toBeNull();
    expect(parsed!.title).toBe("Love and Relationships · Daisy Barte & Evelyn Ann Jordan (Bebiii)");
    expect(parsed!.sections).toHaveLength(4);
    expect(parsed!.sections[0].cardsLine).toBe("Temperance + Two of Cups");
    expect(parsed!.sections[0].matchedCards).toHaveLength(2);
    expect(parsed!.sections[3].cardsLine).toBe("Six of Cups + Wheel of Fortune");
    expect(parsed!.sections[3].overallMessage).toContain("on-off cycle");
  });

  it("returns null on legacy unstructured paragraphs so ReadingText fallback stays intact", () => {
    expect(parseStructuredReading("The Fool steps forward into a quiet morning.", [])).toBeNull();
  });

  it("validates structured multi-question and 10-card readings and renders single-surface HTML with zero em dashes", () => {
    const valid = validateStructuredReadingText(DAISY_EVELYN_TEXT, {
      cards: DAISY_CARDS.map((d) => ({ name: CARDS.find((c) => c.id === d.cardId)!.name })),
      questions: [
        "Magkakaayos pa po ba kami ng person ko?",
        "Matitigil din po ba ang connection ng person ko dito sa 3rd party?",
        "Will my person regret what she's doing behind my back?",
        "Babalik pa din po ba sa akin ang person ko?",
      ],
      spreadSlug: "deep-reading",
    });
    expect(valid).toBe(true);

    const reading: Reading = {
      id: "r-daisy",
      createdAt: "2026-12-07T00:00:00.000Z",
      spreadSlug: "deep-reading",
      spreadName: "Deep Reading · Love and Relationships",
      cards: DAISY_CARDS,
      interpretation: DAISY_EVELYN_TEXT,
      aiGenerated: true,
      category: "Love and Relationships",
      question: "Magkakaayos pa po ba kami ng person ko?",
      additionalQuestions: [
        "Matitigil din po ba ang connection ng person ko dito sa 3rd party?",
        "Will my person regret what she's doing behind my back?",
        "Babalik pa din po ba sa akin ang person ko?",
      ],
      free: false,
    };
    const html = renderToStaticMarkup(createElement(Interpretation, { reading }));
    expect(html).toContain("Love and Relationships · Daisy Barte &amp; Evelyn Ann Jordan (Bebiii)");
    expect(html).toContain("Overall message");
    expect(html).toContain("Temperance + Two of Cups");
    expect(html).not.toContain("\u2014");
  });
});
