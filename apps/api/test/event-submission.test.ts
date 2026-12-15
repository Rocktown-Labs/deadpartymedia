import { describe, expect, it } from "vite-plus/test";
import { normalizeEventTime, parseLineup } from "../src/lib/event-submission";
import { deriveExcerpt, isPlaceholderExcerpt } from "../src/lib/post-content";

describe("normalizeEventTime", () => {
  it("keeps 24-hour times and converts 12-hour ones", () => {
    expect(normalizeEventTime("19:00")).toBe("19:00");
    expect(normalizeEventTime("7:00 PM")).toBe("19:00");
    expect(normalizeEventTime("7pm")).toBe("19:00");
    expect(normalizeEventTime("12:30 am")).toBe("00:30");
    expect(normalizeEventTime("12 PM")).toBe("12:00");
  });

  it("rejects anything that isn't a time", () => {
    expect(normalizeEventTime("doors at seven")).toBeNull();
    expect(normalizeEventTime("25:00")).toBeNull();
    expect(normalizeEventTime("19")).toBeNull();
    expect(normalizeEventTime(undefined)).toBeNull();
  });
});

describe("parseLineup", () => {
  it("splits, trims and de-duplicates names", () => {
    expect(parseLineup(" COPERN, Burning Genesis ,copern,, Scars Tell Stories")).toEqual([
      "COPERN",
      "Burning Genesis",
      "Scars Tell Stories",
    ]);
    expect(parseLineup(undefined)).toEqual([]);
  });
});

describe("post excerpts", () => {
  it("spots placeholder excerpts", () => {
    expect(isPlaceholderExcerpt("...")).toBe(true);
    expect(isPlaceholderExcerpt("[…]")).toBe(true);
    expect(isPlaceholderExcerpt("")).toBe(true);
    expect(isPlaceholderExcerpt(null)).toBe(true);
    expect(isPlaceholderExcerpt("A real excerpt.")).toBe(false);
  });

  it("builds an excerpt from TipTap content", () => {
    const doc = JSON.stringify({
      content: [
        {
          content: [{ text: "Are you tired of the same old house parties?", type: "text" }],
          type: "paragraph",
        },
        { content: [{ text: "Then come out.", type: "text" }], type: "paragraph" },
      ],
      type: "doc",
    });
    expect(deriveExcerpt(doc)).toBe("Are you tired of the same old house parties? Then come out.");
    expect(deriveExcerpt(doc, 30)).toBe("Are you tired of the same old…");
  });
});
