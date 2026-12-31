import { describe, expect, it } from "vitest";
import {
  dayInProgress,
  timeInProgress,
  typedDay,
  typedMoment,
  typedRange,
  typedTime,
} from "./typed-day";

const read = (typed: string) => typedDay(typed, "2027-05-01");

describe("typedDay", () => {
  it.each([
    ["2027-01-06", "2027-01-06"],
    [" 2027-1-6 ", "2027-01-06"],
    ["Jan 6, 2027", "2027-01-06"],
    ["january 6 2027", "2027-01-06"],
    ["6 Jan. 2027", "2027-01-06"],
    ["2027/1/6", "2027-01-06"],
    ["Jan 6th", "2027-01-06"],
    ["January 1st, 2027", "2027-01-01"],
    ["6th January", "2027-01-06"],
    ["22nd Feb 2027", "2027-02-22"],
    ["Sep 30", "2027-09-30"],
    ["Feb 29, 2028", "2028-02-29"],
    ["6 Jan", "2027-01-06"],
    ["1/6", "2027-01-06"],
    ["01/06", "2027-01-06"],
    ["1-6-27", "2027-01-06"],
    ["1/6/2027", "2027-01-06"],
    ["13/6/2027", "2027-06-13"],
    ["1/13", "2027-01-13"],
  ])("reads %s", (typed, day) => {
    expect(read(typed)).toBe(day);
  });

  it.each([
    "",
    "next week",
    "13/13/2027",
    "0/6",
    "1/6-27",
    "2027/1-6",
    "6th",
    "2/30",
    "Feb 29, 2027",
    "2027-13-01",
    "Foo 6, 2027",
    "2027",
  ])("doesn't guess at %j", (typed) => {
    expect(read(typed)).toBeNull();
  });
});

describe("typedDay without a year", () => {
  it.each([
    ["Jan 6", "2026-12-31", "2027-01-06"],
    ["12/28", "2027-01-02", "2026-12-28"],
    ["Jun 1", "2026-12-31", "2027-06-01"],
    ["8/1", "2026-12-31", "2026-08-01"],
    ["Feb 29", "2027-12-01", "2028-02-29"],
  ])("takes the year nearest to the day: %s on %s", (typed, today, day) => {
    expect(typedDay(typed, today)).toBe(day);
  });
});

describe("dayInProgress", () => {
  const goes = (typed: string) => dayInProgress(typed, "2026-12-31");
  it.each([
    ["1", "2027-01-01"],
    ["01", "2027-01-01"],
    ["1/", "2027-01-01"],
    ["1/0", "2027-01-01"],
    ["11", "2026-11-01"],
    ["Jan", "2027-01-01"],
    ["2028-03", "2028-03-01"],
    ["2028/3/", "2028-03-01"],
    ["2028-03-0", "2028-03-01"],
  ])("goes to the month of %j", (typed, month) => {
    expect(goes(typed)).toEqual({ month });
  });

  it.each([
    ["1/6", "2027-01-06"],
    ["01-06", "2027-01-06"],
    ["1/6/", "2027-01-06"],
    ["1/6/202", "2027-01-06"],
    ["1/6/2028", "2028-01-06"],
    ["Jan 6, 2", "2027-01-06"],
    ["Jan 6t", "2027-01-06"],
    ["Jan 6th, 2", "2027-01-06"],
    ["Jan 6, 2028, 2:3", "2028-01-06"],
    ["Jan 6, 2028, 2:30 p", "2028-01-06"],
  ])("selects the day of %j", (typed, day) => {
    expect(goes(typed)).toEqual({ day });
  });

  it.each(["", "0", "13", "next", "2028"])("stays where it is for %j", (typed) => {
    expect(goes(typed)).toBeNull();
  });
});

describe("typedTime", () => {
  it.each([
    ["4", "16:00"],
    ["4:30", "16:30"],
    ["04:30", "04:30"],
    ["4 am", "04:00"],
    ["7", "07:00"],
    ["11", "11:00"],
    ["12", "12:00"],
    ["16", "16:00"],
    ["1645", "16:45"],
    ["0430", "04:30"],
    ["2p", "14:00"],
    ["2:45a", "02:45"],
    ["Noon", "12:00"],
    ["2:45\u202fPM", "14:45"],
  ])("reads %s", (typed, time) => {
    expect(typedTime(typed)).toBe(time);
  });

  it.each(["", "26", "26:00", "2645", "164", "4:3", "4:75", "13p", "afternoon", "soon", "Jan 4"])(
    "doesn't guess at %j",
    (typed) => {
      expect(typedTime(typed)).toBeNull();
    },
  );
});

describe("timeInProgress", () => {
  it.each([
    ["4", "16:00"],
    ["4:", "16:00"],
    ["4:3", "16:30"],
    ["2:30 a", "02:30"],
    ["2 p", "14:00"],
    ["164", "16:40"],
    ["230", "14:30"],
    ["1645", "16:45"],
    ["noon", "12:00"],
    ["", null],
    ["soon", null],
  ])("goes from %j to %s", (typed, time) => {
    expect(timeInProgress(typed)).toBe(time);
  });
});

describe("typedMoment", () => {
  it.each([
    ["Jan 15, 2027, 2:30 PM", "2027-01-15T14:30"],
    // As browsers write it, with a narrow space.
    ["Jan 15, 2027, 2:30\u202fPM", "2027-01-15T14:30"],
    ["15 January 2027 at 2pm", "2027-01-15T14:00"],
    ["Jan 15 14:30", "2027-01-15T14:30"],
    ["Jan 15th, 2027, 2p", "2027-01-15T14:00"],
    ["2027/1/15 noon", "2027-01-15T12:00"],
    ["Jan 15, 2027, 12:05 a.m.", "2027-01-15T00:05"],
    ["2027-01-15 2:30 PM", "2027-01-15T14:30"],
    ["1/15/2027 14:30", "2027-01-15T14:30"],
    ["2027-01-15T14:30:45+02:00", "2027-01-15T14:30:45+02:00"],
  ])("reads %s", (typed, moment) => {
    expect(typedMoment(typed, "2027-05-01")).toBe(moment);
  });

  it.each([
    "Jan 15, 2027",
    "Jan 15 2027",
    "2:30 PM",
    "Jan 15, 2027, 26:00",
    "Jan 15, 2027, 13:00 PM",
    "Jan 15, 2027, 2:75 PM",
    "2027-02-30T14:30",
  ])("doesn't guess at %j", (typed) => {
    expect(typedMoment(typed, "2027-05-01")).toBeNull();
  });
});

describe("typedRange", () => {
  it.each([
    ["Jan 15, 2027 – Jan 20, 2027", "2027-01-15", "2027-01-20"],
    ["Jan 15 - Jan 20, 2028", "2028-01-15", "2028-01-20"],
    ["Jan 15, 2028 to Jan 20", "2028-01-15", "2028-01-20"],
    ["2027-01-15/2027-01-20", "2027-01-15", "2027-01-20"],
    ["Jan 15, 2027, 2:30 PM – Jan 16, 2027, 9 AM", "2027-01-15T14:30", "2027-01-16T09:00"],
    ["Jan 15, 2027, 2:30 PM – 4:00 PM", "2027-01-15T14:30", "2027-01-15T16:00"],
    ["Jan 15, 2027", "2027-01-15", null],
    ["1/15/2027 – 1/20", "2027-01-15", "2027-01-20"],
    ["Dec 30, 2027 – Jan 2", "2027-12-30", "2028-01-02"],
    ["Dec 30 – Jan 2, 2028", "2027-12-30", "2028-01-02"],
  ])("reads %s", (typed, start, end) => {
    expect(typedRange(typed, "2027-05-01")).toEqual({ start, end });
  });

  it.each(["", "next week", "Jan 15, 2027 – ", "13/13/2027", "Jan 15, 2027 – 4:00 PM"])(
    "doesn't guess at %j",
    (typed) => {
      expect(typedRange(typed, "2027-05-01")).toBeNull();
    },
  );
});
