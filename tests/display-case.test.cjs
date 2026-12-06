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

test("heading case keeps common contractions and possessives intact", () => {
  assert.equal(headingCase("couldn't load the project's data"), "Couldn't Load the Project's Data");
  assert.equal(headingCase("Couldn'T Load the Student’S Record"), "Couldn't Load the Student’s Record");
  assert.equal(headingCase("we’re ready: don’t change the HOD’s access"), "We’re Ready: Don’t Change the HOD’s Access");
  assert.equal(headingCase("they’ve said it’s ready, but we’ll check"), "They’ve Said It’s Ready, but We’ll Check");
  assert.equal(headingCase("O’Neill’s PDF isn’t available"), "O’Neill’s PDF Isn’t Available");
});
