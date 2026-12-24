import assert from "node:assert/strict";
import { test } from "node:test";
import { findConflicts } from "../../shared/find-conflicts.ts";

test("events that overlap are pointed out", () => {
  const event = (title: string, startHour: number, endHour: number) => ({
    title,
    start: new Date(2026, 11, 30, startHour),
    end: new Date(2026, 11, 30, 0, endHour * 60),
  });
  const dinner = event("Dinner", 17, 19);
  assert.deepEqual(findConflicts([event("Swim", 18, 18.5), dinner]), [
    "Wed: Dinner (5 PM-7 PM) and Swim (6 PM-6:30 PM)",
  ]);
  assert.deepEqual(findConflicts([dinner, event("Movie", 19, 21)]), [], "right after isn't a conflict");
  assert.deepEqual(findConflicts([dinner, { ...dinner }]), [], "the same event twice");
  assert.deepEqual(
    findConflicts([event("No School", 9, 16), event("Dentist", 15, 16)]),
    [],
    "a long one is just a backdrop",
  );
});
