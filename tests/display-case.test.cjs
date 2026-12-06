const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const output = ts.transpileModule(fs.readFileSync(require.resolve("../lib/display-case.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exportsUnderTest = {};
new Function("exports", output)(exportsUnderTest);
const { headingCase, normalizePersonName } = exportsUnderTest;

test("names display consistently independent of the input case", () => {
  assert.equal(normalizePersonName("  Williams   yagezie  "), "Williams Yagezie");
  assert.equal(normalizePersonName("AMINA   O’NEILL-ADE"), "Amina O’Neill-Ade");
  assert.equal(normalizePersonName("àlàbí"), "Àlàbí");
  assert.equal(normalizePersonName(undefined), "");
});

test("heading case preserves acronyms and capitalises a new clause", () => {
  assert.equal(headingCase("Chapter Two: Literature Review deadline extension"), "Chapter Two: Literature Review Deadline Extension");
  assert.equal(headingCase("Review PDF and reminders"), "Review PDF and Reminders");
});
