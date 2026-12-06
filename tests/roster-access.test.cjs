const { test } = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const path = require("node:path");
const mod = { exports: {} };
new Function("module", "exports", ts.transpileModule(
  fs.readFileSync(path.join(__dirname, "../lib/roster-access.ts"), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText)(mod, mod.exports);

const { canManageDepartmentRoster, isRemovableProfile, mustReassignBeforeRemoval } = mod.exports;
const hod = { role: "hod", uid: "hod-001", department: "Computer Science" };

test("roster management rejects public role claims unless the exact HOD UID is authorized", () => {
  assert.equal(canManageDepartmentRoster(hod, "hod-010, hod-001 "), true);
  assert.equal(canManageDepartmentRoster(hod, "hod-001-prefixed"), false);
  assert.equal(canManageDepartmentRoster(hod, undefined), false);
  assert.equal(canManageDepartmentRoster({ ...hod, uid: "new-account" }, "hod-001"), false);
  assert.equal(canManageDepartmentRoster({ ...hod, role: "supervisor" }, "hod-001"), false);
  assert.equal(canManageDepartmentRoster(null, "hod-001"), false);
});

test("a removal target must be a student or supervisor in the same department", () => {
  for (const role of ["student", "supervisor"]) {
    assert.equal(isRemovableProfile(hod, { ...hod, uid: "other", role }), true);
    assert.equal(isRemovableProfile(hod, { ...hod, uid: "other", role, department: "Civil Engineering" }), false);
    assert.equal(isRemovableProfile(hod, { ...hod, role }), false);
  }
  assert.equal(isRemovableProfile(hod, { ...hod, uid: "another-hod" }), false);
  assert.equal(isRemovableProfile(hod, { uid: "missing", role: undefined, department: undefined }), false);
});

test("a supervisor retains their profile while any unarchived project still needs reassignment", () => {
  assert.equal(mustReassignBeforeRemoval("supervisor", []), false);
  assert.equal(mustReassignBeforeRemoval("supervisor", ["archived"]), false);
  for (const state of ["active", "submitted", "approved", undefined]) {
    assert.equal(mustReassignBeforeRemoval("supervisor", ["archived", state]), true);
  }
  assert.equal(mustReassignBeforeRemoval("student", ["active"]), false);
});
