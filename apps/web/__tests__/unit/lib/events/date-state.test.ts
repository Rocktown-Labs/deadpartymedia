import {
  formatEventTime,
  getLocalDateKey,
  isActiveEventDate,
  isPastEventDateKey,
  parseEventDate,
} from "@/lib/events/date-state";

describe("event date state helpers", () => {
  const noon = new Date(2026, 1, 20, 12, 0, 0);

  it("formats a local date key without timezone rollover", () => {
    expect(getLocalDateKey(noon)).toBe("2026-02-20");
  });

  it("treats events on the current day as active", () => {
    expect(isActiveEventDate("2026-02-20", noon)).toBeTruthy();
    expect(isPastEventDateKey("2026-02-20", noon)).toBeFalsy();
  });

  it("treats events before the current day as past", () => {
    expect(isActiveEventDate("2026-02-19", noon)).toBeFalsy();
    expect(isPastEventDateKey("2026-02-19", noon)).toBeTruthy();
  });
});

describe(parseEventDate, () => {
  it("parses a date-only key as local midnight, not UTC", () => {
    const date = parseEventDate("2026-08-06");
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(7);
    expect(date.getDate()).toBe(6);
    expect(date.getHours()).toBe(0);
  });

  it("falls back to Date parsing for anything else", () => {
    expect(parseEventDate("2026-08-06T20:00:00Z").toISOString()).toBe("2026-08-06T20:00:00.000Z");
  });
});

describe("formatEventTime", () => {
  it("formats stored 24-hour times for display", () => {
    expect(formatEventTime("19:00")).toBe("7:00 PM");
    expect(formatEventTime("00:30")).toBe("12:30 AM");
    expect(formatEventTime("12:05")).toBe("12:05 PM");
  });

  it("passes legacy text and empty values through", () => {
    expect(formatEventTime("7:00 PM")).toBe("7:00 PM");
    expect(formatEventTime("Doors at 8")).toBe("Doors at 8");
    expect(formatEventTime(null)).toBe("");
  });
});
