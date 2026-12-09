import assert from "node:assert/strict";
import test from "node:test";
import { inspect, seedDB, type UserAccount } from "./model.ts";

test("tester cannot delete even though the role can edit", () => {
  const tester = seedDB().users[1]!;
  const result = inspect(tester, ["record.delete"], "ลบรายการ", 1);
  assert.equal(result.allowed, false);
  assert.match(result.rows[0]!.because, /ไม่ได้ให้สิทธิ์นี้/);
});

test("grant override opens a menu the role does not have", () => {
  const tester = structuredClone(seedDB().users[3]!) as UserAccount;
  tester.overrides = { "stats.view": "grant" };
  const result = inspect(tester, ["stats.view"], "เปิดสถิติ", 1);
  assert.equal(result.allowed, true);
  assert.match(result.rows[0]!.because, /ให้เพิ่ม/);
});

test("revoke beats the role grant", () => {
  const admin = structuredClone(seedDB().users[0]!) as UserAccount;
  admin.overrides = { "rights.manage": "revoke" };
  const result = inspect(admin, ["rights.manage"], "เปิดสิทธิ์", 1);
  assert.equal(result.allowed, false);
  assert.equal(result.rows[0]!.fromRole, true);
  assert.equal(result.rows[0]!.override, "revoke");
});

test("a compound action fails when any row fails", () => {
  const chief = structuredClone(seedDB().users[0]!) as UserAccount;
  chief.roleId = "chief";
  const result = inspect(chief, ["docs.manage", "record.delete"], "ลบไฟล์", 1);
  assert.equal(result.rows[0]!.decision, "allow");
  assert.equal(result.rows[1]!.decision, "deny");
  assert.equal(result.allowed, false);
});
