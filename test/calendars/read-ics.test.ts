process.env.TZ = "America/New_York";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dropCopies, pickDays } from "../../src/calendars/calendar-event.ts";
import { readIcs } from "../../src/calendars/read-ics.ts";

const TIMEZONES = `BEGIN:VTIMEZONE
TZID:America/Los_Angeles
BEGIN:DAYLIGHT
TZOFFSETFROM:-0800
TZOFFSETTO:-0700
DTSTART:19700308T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0700
TZOFFSETTO:-0800
DTSTART:19701101T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
END:VTIMEZONE`;

function read(...events: string[]) {
  const text = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "X-WR-CALNAME:Sam@Example.com",
    TIMEZONES,
    ...events.map((event) => `BEGIN:VEVENT\n${event}\nEND:VEVENT`),
    "END:VCALENDAR",
  ].join("\n");
  return readIcs(text.replaceAll("\n", "\r\n"), new Date(2027, 1, 1), new Date(2027, 3, 1));
}
const listTimes = (...events: string[]) =>
  read(...events).map(({ title, start_ts, end_ts }) => `${title}: ${start_ts} to ${end_ts}`);

test("times from other time zones and UTC come out in local time", () => {
  assert.deepEqual(
    listTimes(
      "UID:a\nSUMMARY:Call\nDTSTART;TZID=America/Los_Angeles:20270210T090000\nDTEND;TZID=America/Los_Angeles:20270210T100000",
      "UID:b\nSUMMARY:Gym\nDTSTART:20270320T010000Z\nDTEND:20270320T020000Z",
    ),
    [
      "Call: 2027-02-10T12:00:00-05:00 to 2027-02-10T13:00:00-05:00",
      "Gym: 2027-03-19T21:00:00-04:00 to 2027-03-19T22:00:00-04:00",
    ],
  );
});

test("all-day events stay plain dates", () => {
  const [trip, birthday] = read(
    "UID:a\nSUMMARY:Trip\nDTSTART;VALUE=DATE:20270210\nDTEND;VALUE=DATE:20270213",
    "UID:b\nSUMMARY:Birthday\nDTSTART;VALUE=DATE:19900305\nRRULE:FREQ=YEARLY",
  );
  assert.deepEqual([trip!.start_ts, trip!.end_ts, trip!.all_day], ["2027-02-10", "2027-02-13", 1]);
  assert.deepEqual([birthday!.start_ts, birthday!.end_ts], ["2027-03-05", "2027-03-06"]);
});

test("a repeating event keeps its clock time, skips canceled dates, and follows changed ones", () => {
  assert.deepEqual(
    listTimes(
      "UID:a\nSUMMARY:Swim\nDTSTART;TZID=America/Los_Angeles:20270303T140000\nDTEND;TZID=America/Los_Angeles:20270303T150000\nRRULE:FREQ=WEEKLY;COUNT=4\nEXDATE;TZID=America/Los_Angeles:20270310T140000",
      "UID:a\nSUMMARY:Swim meet\nRECURRENCE-ID;TZID=America/Los_Angeles:20270317T140000\nDTSTART;TZID=America/Los_Angeles:20270318T160000\nDTEND;TZID=America/Los_Angeles:20270318T170000",
    ),
    [
      "Swim: 2027-03-03T17:00:00-05:00 to 2027-03-03T18:00:00-05:00",
      "Swim meet: 2027-03-18T19:00:00-04:00 to 2027-03-18T20:00:00-04:00",
      "Swim: 2027-03-24T17:00:00-04:00 to 2027-03-24T18:00:00-04:00",
    ],
  );
});

test("canceled events and declined invites are left out", () => {
  const time = "DTSTART:20270210T150000Z\nDTEND:20270210T160000Z";
  const titles = read(
    `UID:a\nSUMMARY:Off\nSTATUS:CANCELLED\n${time}`,
    `UID:b\nSUMMARY:No thanks\nATTENDEE;PARTSTAT=DECLINED:mailto:sam@example.com\n${time}`,
    `UID:c\nSUMMARY:Lunch\nATTENDEE;PARTSTAT=DECLINED:mailto:other@example.com\n${time}`,
    `UID:d\nSUMMARY:Just one date\nRECURRENCE-ID:20270210T150000Z\n${time}`,
  ).map(({ title }) => title);
  assert.deepEqual(titles, ["Lunch", "Just one date"]);
});

test("something that isn't a calendar is refused, and a silly repeat rule ends", () => {
  assert.throws(() => readIcs("<html>hi</html>", new Date(), new Date()));
  assert.throws(() => readIcs("", new Date(), new Date()));
  assert.ok(read("UID:a\nSUMMARY:Spam\nDTSTART:20270210T000000Z\nRRULE:FREQ=SECONDLY").length <= 10_000);
});

test("events are picked by day, and copies of family events are dropped", () => {
  const timed = (title: string, start_ts: string, end_ts: string) => ({ title, start_ts, end_ts, all_day: 0 });
  const allDay = { title: "Trip", start_ts: "2027-02-10", end_ts: "2027-02-12", all_day: 1 };
  const lateShow = timed("Show", "2027-02-11T20:00:00-05:00", "2027-02-12T00:00:00-05:00");
  assert.deepEqual(pickDays([allDay, lateShow], "2027-02-11", "2027-02-11").length, 2);
  assert.deepEqual(pickDays([allDay, lateShow], "2027-02-12", "2027-02-14"), [], "both ended the day before");
  assert.deepEqual(pickDays([allDay], "2027-02-01", "2027-02-09"), []);
  assert.deepEqual(dropCopies([lateShow, allDay], [timed("show ", "2027-02-12T01:00:00Z", "2027-02-12T05:00:00Z")]), [
    allDay,
  ]);
});
