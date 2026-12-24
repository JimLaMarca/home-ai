import assert from "node:assert/strict";
import { test } from "node:test";
import { describeRoom } from "../../tools/house-temperature.ts";

test("a room says its temperature, and when the reading can't be trusted", () => {
  assert.equal(
    describeRoom({ name: "Kitchen", temp_f: 67.6, humidity: 41, stale: false }),
    "- Kitchen: 68°F, 41% humidity",
  );
  assert.match(describeRoom({ name: "Kitchen", temp_f: 67.6, humidity: null, stale: true }), /68°F \(an old reading/);
  assert.match(describeRoom({ name: "Attic", temp_f: null, humidity: null, stale: true }), /no reading/);
});
