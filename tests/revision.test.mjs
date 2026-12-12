import test from "node:test";
import assert from "node:assert/strict";
import { destination } from "../src/revision.js";

test("concurrent offline edits, deletion and repeated deliveries preserve both branches", () => {
  const original = { id: "note", base: null, edit: "initial" };
  assert.equal(destination(original, undefined), "note");
  const phone = { ...original, base: "initial", edit: "phone-edit" };
  const pc = { ...original, base: "initial", edit: "pc-edit", trash: true };
  assert.equal(destination(pc, "initial"), "note");
  assert.equal(destination(pc, "pc-edit"), "note");
  assert.equal(destination(phone, "pc-edit"), "copy-phone-edit");
  assert.equal(destination(phone, "pc-edit"), "copy-phone-edit");
});
