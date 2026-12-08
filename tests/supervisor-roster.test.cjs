const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

test("the supervisor roster retains completed assigned projects and excludes archives", async () => {
  const source = fs.readFileSync(path.join(__dirname, "../lib/firestore/projects.ts"), "utf8");
  const module = { exports: {} };
  const rows = [
    { id: "active", supervisorId: "own", status: "active" },
    { id: "submitted", supervisorId: "own", status: "submitted" },
    { id: "complete", supervisorId: "own", status: "approved", finalApproved: true },
    { id: "archived", supervisorId: "own", status: "archived", finalApproved: true },
    { id: "other", supervisorId: "other", status: "approved", finalApproved: true },
    { id: "unassigned", supervisorId: "", status: "active" },
  ];
  const mocks = {
    "firebase/firestore": {
      collection: () => ({ withConverter: () => ({}) }),
      query: (_, ...constraints) => constraints,
      where: (field, op, value) => row => op === "in" ? value.includes(row[field]) : row[field] === value,
      orderBy: () => () => true,
    },
    "@/lib/firebase": { getDb: () => ({}) },
    "./paths": { paths: { projects: "projects" } },
    "./pagination": { fetchPage: (constraints, params) => {
      assert.deepEqual(params, { pageSize: 3 });
      return { items: rows.filter(row => constraints.every(match => match(row))), hasMore: false, cursor: null };
    } },
    "@/lib/defence-schedule": { isDefenceSchedule: () => false },
    "@/lib/milestone": { projectWithCurrentHealth: row => row },
  };
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  new Function("module", "exports", "require", "fetch", js)(
    module, module.exports, id => mocks[id] ?? {},
    async () => ({ ok: true, json: async () => ({ schedule: null }) }),
  );
  const { getSupervisorRosterPage } = module.exports;
  const page = await getSupervisorRosterPage("own", { pageSize: 3 });
  assert.deepEqual(page.items.map(row => row.id), ["active", "submitted", "complete"]);
  assert.equal(page.items[2].finalApproved, true);
  assert.deepEqual((await getSupervisorRosterPage("")).items, []);
});
