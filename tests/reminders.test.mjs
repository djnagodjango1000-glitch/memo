import test from "node:test";
import assert from "node:assert/strict";
globalThis.location = { origin: "http://localhost" };
const { occurrence, validReminder } = await import("../src/reminders.js");
test("recurring reminders keep local time and original day after short months", () => {
  const at = (month, day) => +new Date(2027, month - 1, day, 9, 30);
  const monthly = validReminder({
    at: at(1, 31),
    sound: "bell",
    repeat: "month",
  });
  assert.equal(occurrence(monthly, at(2, 1)), at(2, 28));
  assert.equal(occurrence(monthly, at(2, 28) + 1), at(3, 31));
  assert.equal(occurrence({ ...monthly, repeat: "week" }, at(2, 1)), at(2, 7));
  assert.equal(
    occurrence({ ...monthly, repeat: "day" }, at(2, 2) + 1),
    at(2, 3),
  );
  assert.deepEqual(validReminder({ at: at(3, 1), sound: "chime" }), {
    at: at(3, 1),
    sound: "chime",
  });
});
