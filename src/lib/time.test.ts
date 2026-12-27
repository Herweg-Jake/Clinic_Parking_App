import assert from "node:assert/strict";
import { test } from "node:test";
import { isWeekendDay } from "./config";
import {
  clinicDayOfWeek,
  clinicMonthName,
  formatClinicTime,
  startOfClinicDay,
  startOfClinicMonth,
} from "./time";

// Pacific is UTC-8 in winter and UTC-7 during daylight saving time.
const at = (iso: string) => new Date(iso);
const iso = (date: Date) => date.toISOString();

test("the day starts at midnight Pacific, not midnight UTC", () => {
  assert.equal(iso(startOfClinicDay(at("2026-12-26T23:51:00Z"))), "2026-12-26T08:00:00.000Z");
  // 5 PM Pacific on the 26th is already the 27th in UTC.
  assert.equal(iso(startOfClinicDay(at("2026-12-27T01:00:00Z"))), "2026-12-26T08:00:00.000Z");
  assert.equal(iso(startOfClinicDay(at("2026-07-04T18:00:00Z"))), "2026-07-04T07:00:00.000Z");
});

test("the day starts at midnight exactly", () => {
  assert.equal(iso(startOfClinicDay(at("2026-12-26T08:00:00.000Z"))), "2026-12-26T08:00:00.000Z");
  assert.equal(iso(startOfClinicDay(at("2026-12-26T07:59:59.999Z"))), "2026-12-25T08:00:00.000Z");
});

test("the month starts on the 1st in Pacific time", () => {
  // 6 PM Pacific on Nov 30 is Dec 1 in UTC, but still November at the clinic.
  assert.equal(iso(startOfClinicMonth(at("2026-12-01T02:00:00Z"))), "2026-11-01T07:00:00.000Z");
  assert.equal(clinicMonthName(at("2026-12-01T02:00:00Z")), "November");
  // Midnight Pacific on Dec 1.
  assert.equal(iso(startOfClinicMonth(at("2026-12-01T08:00:00Z"))), "2026-12-01T08:00:00.000Z");
  assert.equal(clinicMonthName(at("2026-12-01T08:00:00Z")), "December");
});

test("the month start is right across a year change", () => {
  assert.equal(iso(startOfClinicMonth(at("2027-01-01T05:00:00Z"))), "2026-12-01T08:00:00.000Z");
  assert.equal(iso(startOfClinicMonth(at("2027-01-01T09:00:00Z"))), "2027-01-01T08:00:00.000Z");
});

test("days and months that contain a daylight-saving change", () => {
  // Clocks go forward Mar 8, 2026: the day starts at UTC-8 and ends at UTC-7.
  assert.equal(iso(startOfClinicDay(at("2026-03-08T20:00:00Z"))), "2026-03-08T08:00:00.000Z");
  assert.equal(iso(startOfClinicDay(at("2026-03-09T20:00:00Z"))), "2026-03-09T07:00:00.000Z");
  assert.equal(iso(startOfClinicMonth(at("2026-03-20T20:00:00Z"))), "2026-03-01T08:00:00.000Z");
  // Clocks go back Nov 1, 2026.
  assert.equal(iso(startOfClinicDay(at("2026-11-01T20:00:00Z"))), "2026-11-01T07:00:00.000Z");
  assert.equal(iso(startOfClinicMonth(at("2026-11-20T20:00:00Z"))), "2026-11-01T07:00:00.000Z");
});

test("weekend pricing runs Friday through Sunday, Pacific time", () => {
  assert.equal(isWeekendDay(at("2026-12-04T06:00:00Z")), false); // Thu 10 PM
  assert.equal(isWeekendDay(at("2026-12-04T08:00:00Z")), true); // Fri 12 AM
  assert.equal(isWeekendDay(at("2026-12-07T07:59:00Z")), true); // Sun 11:59 PM
  assert.equal(isWeekendDay(at("2026-12-07T08:00:00Z")), false); // Mon 12 AM
  assert.equal(clinicDayOfWeek(at("2026-12-07T07:59:00Z")), 0);
});

test("times are shown in Pacific", () => {
  assert.equal(formatClinicTime(at("2026-12-26T22:14:00Z")).replace(/\s/g, " "), "2:14 PM");
});
