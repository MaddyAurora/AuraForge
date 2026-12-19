import { describe, expect, it } from "vitest";

import { dayLabel } from "./HistoryGroup";

describe("dayLabel", () => {
  const now = new Date(2026, 11, 19, 10, 0);

  it("calls the current day Today, even just after midnight", () => {
    expect(dayLabel(new Date(2026, 11, 19, 0, 1).getTime(), now)).toBe("Today");
  });

  it("calls the day before Yesterday, even late in it", () => {
    expect(dayLabel(new Date(2026, 11, 18, 23, 59).getTime(), now)).toBe("Yesterday");
  });

  it("names any earlier day by its date", () => {
    const earlier = new Date(2026, 11, 10, 12, 0);
    expect(dayLabel(earlier.getTime(), now)).toBe(
      earlier.toLocaleDateString(undefined, { dateStyle: "long" }),
    );
  });

  it("puts a change with no time under Earlier", () => {
    expect(dayLabel(undefined, now)).toBe("Earlier");
  });
});
