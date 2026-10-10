import { describe, expect, it } from "vitest";
import { combineEventDateTime, formatEventDate, parseEventDate, parseEventTime, splitOccurredAt } from "../src/clock";

describe("event date and time", () => {
  it("parses HH:MM", () => {
    expect(parseEventTime("4:09")).toEqual({ hours: 4, minutes: 9 });
    expect(parseEventTime("04:09")).toEqual({ hours: 4, minutes: 9 });
    expect(parseEventTime("24:00")).toBeNull();
  });

  it("parses DD:MM:YY and DD/MM/YYYY", () => {
    expect(parseEventDate("09:10:26")).toBe("2026-10-09");
    expect(parseEventDate("09/10/2026")).toBe("2026-10-09");
    expect(formatEventDate("2026-10-09")).toBe("09:10:26");
  });

  it("prefills the job date when time is set without a date", () => {
    expect(combineEventDateTime("", "04:09", "2026-10-09")).toEqual({ ok: true, iso: "2026-10-09T04:09:00" });
  });

  it("allows empty time on a draft", () => {
    expect(combineEventDateTime("09:10:26", "", "2026-10-09")).toEqual({ ok: true, iso: null });
  });

  it("splits a stored timestamp back into date and time", () => {
    expect(splitOccurredAt("2026-10-09T04:09:00", "2026-10-10")).toEqual({ date: "09:10:26", time: "04:09" });
    expect(splitOccurredAt(null, "2026-10-09")).toEqual({ date: "09:10:26", time: "" });
  });

  it("rejects a bad date or a time without a day to attach to", () => {
    expect(combineEventDateTime("99:99:99", "04:09", "2026-10-09").ok).toBe(false);
    expect(combineEventDateTime("", "04:09", null)).toEqual({ ok: false, reason: "Add a date as DD:MM:YY." });
  });
});
