import assert from "node:assert/strict";
import test from "node:test";
import { judgeRestore } from "./restore.ts";

const backup = [
  { id: "a", place: "lab", lab: "12", yy: "69" },
  { id: "b", place: "field", lab: "3", yy: "68" },
];
const live = [{ id: "a", place: "lab", lab: "99", yy: "69" }];

test("กู้ทดลองได้เมื่อสำเนาเขียนกลับมาตรงและข้อมูลจริงไม่เปลี่ยน", () => {
  const verdict = judgeRestore(backup, backup, live, live, 2);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.count, 2);
});

test("ไม่ผ่านเมื่อกู้แล้วข้อมูลไม่ตรงสำเนา", () => {
  const verdict = judgeRestore(backup, [backup[0]], live, live, 2);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.issue, "กู้แล้วข้อมูลไม่ตรงสำเนา");
});

test("ไม่ผ่านเมื่อข้อมูลจริงถูกเปลี่ยนระหว่างทดสอบ", () => {
  const verdict = judgeRestore(backup, backup, live, backup, 2);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.issue, "ข้อมูลจริงถูกเปลี่ยนระหว่างทดสอบ");
});

test("ไม่ผ่านเมื่อไม่มีสำเนา", () => {
  const verdict = judgeRestore([], null, live, live, null);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.issue, "ไม่มีสำเนาให้อ่าน");
});
