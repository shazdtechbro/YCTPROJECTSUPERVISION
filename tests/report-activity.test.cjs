const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");

require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename,
);

const timestamp = millis => ({ toMillis: () => millis });
let user;
let records;
const reads = [];
function collection(prefix, filters = []) {
  return {
    where(key, op, target) { return collection(prefix, [...filters, [key, op, target]]); },
    select() { return this; },
    async get() {
      reads.push(prefix);
      return { docs: Object.entries(records)
        .filter(([p, fields]) => p.startsWith(prefix + "/") && !p.slice(prefix.length + 1).includes("/") &&
          filters.every(([key, op, target]) => op === "==" ? fields[key] === target
            : op === ">=" ? fields[key]?.toMillis() >= target.toMillis()
              : fields[key]?.toMillis() <= target.toMillis()))
        .map(([p, fields]) => ({ id: p.split("/").at(-1), get: key => fields[key],
          ref: { path: p, collection: child => collection(p + "/" + child) } })) };
    },
  };
}

const originalLoad = Module._load;
Module._load = function (id, parent, main) {
  if (id === "@/lib/auth/session") return { getSessionUser: async () => user };
  if (id === "@/lib/firebase-admin") return { getAdminDb: () => ({ collection }) };
  if (id === "firebase-admin/firestore") return { Timestamp: { fromMillis: timestamp } };
  if (id.startsWith("@/")) id = path.join(root, id.slice(2));
  return originalLoad.call(this, id, parent, main);
};

const { GET } = require("../app/api/reports/activity/route.ts");

test("report rejects non-HOD sessions without reading records", async () => {
  for (user of [null, { role: "student", department: "Computing" }, { role: "supervisor", department: "Computing" }]) {
    assert.equal((await GET()).status, 403);
  }
  assert.deepEqual(reads, []);
});

test("report returns the exact scoped 60-day records, including recent comments on older submissions", async () => {
  user = { role: "hod", department: "Computing" };
  const now = Date.now();
  const daysAgo = days => timestamp(now - days * 86_400_000);
  records = {
    "projects/p": { department: "Computing", title: "a project" },
    "projects/foreign": { department: "Other", title: "Foreign project" },
    "projects/p/submissions/old": { fileName: "old.pdf", createdAt: daysAgo(90) },
    "projects/p/submissions/valid": { fileName: "new.pdf", submittedByName: "william example", version: 2, createdAt: daysAgo(5), status: "pending_review" },
    "projects/p/submissions/valid/comments/c2": { body: "Another comment", createdAt: daysAgo(4) },
    "projects/p/submissions/old/comments/c1": { body: "Recent feedback", authorName: "lecturer example", createdAt: daysAgo(2) },
    "projects/p/submissions/old/comments/too-old": { body: "Old feedback", createdAt: daysAgo(64) },
    "projects/p/tickets/task": { title: "Fix task", status: "in_progress", createdAt: daysAgo(1) },
    "projects/p/tickets/too-old": { title: "Old task", status: "done", createdAt: daysAgo(62) },
    "projects/foreign/submissions/foreign": { fileName: "foreign.pdf", createdAt: daysAgo(1) },
    "projects/foreign/tickets/foreign": { title: "Foreign task", createdAt: daysAgo(1) },
  };
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const result = await response.json();
  assert.deepEqual(result.submissions.map(row => row.title), ["new.pdf"]);
  assert.equal(result.submissions[0].actorName, "William Example");
  assert.deepEqual(result.comments.map(row => row.detail), ["Recent feedback", "Another comment"]);
  assert.equal(result.comments[0].href, "/hod/projects/p?tab=feedback&submission=old");
  assert.deepEqual(result.tasks.map(row => row.title), ["Fix task"]);
  assert.ok(reads.every(prefix => !prefix.includes("foreign")));
});
