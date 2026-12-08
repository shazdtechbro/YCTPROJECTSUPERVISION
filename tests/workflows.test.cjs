const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
// Execute the actual TypeScript route handlers with deterministic service doubles.
// These tests exercise authorization and persisted results, not real cloud credentials.
require.extensions[".ts"] = (module, filename) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
    filename,
  );
let user, db, auth, passwordVerified;
const signedFiles = [];
const originalLoad = Module._load;
Module._load = function (id, parent, main) {
  if (id === "server-only") return {};
  if (id === "@/lib/supabase-admin") return {
    createSubmissionSignedUrl: async (...args) => { signedFiles.push(args); return "https://storage.example.test/signed-file"; },
  };
  if (id === "@/lib/firebase-admin")
    return { getAdminDb: () => db, getAdminAuth: () => auth };
  if (id === "@/lib/auth/session") return { getSessionUser: async () => user, SESSION_COOKIE: "__session" };
  if (id === "firebase-admin/firestore")
    return {
      ...originalLoad.call(this, id, parent, main),
      FieldValue: {
        serverTimestamp: () => ({ sentinel: "time" }),
        increment: (n) => ({ sentinel: "increment", n }),
      },
    };
  if (id.startsWith("@/")) id = path.join(root, id.slice(2));
  return originalLoad.call(this, id, parent, main);
};
function merge(a, b) {
  const result = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (v?.sentinel === "increment") result[k] = (result[k] ?? 0) + v.n;
    else if (v?.sentinel === "time")
      result[k] = { toDate: () => new Date(), toMillis: () => Date.now() };
    else if (v && typeof v === "object" && !Array.isArray(v))
      result[k] = merge(result[k] ?? {}, v);
    else result[k] = v;
  }
  return result;
}
class Store {
  constructor(entries) {
    this.data = new Map(Object.entries(entries));
    this.serial = 0;
  }
  doc(p) {
    const store = this;
    return {
      path: p,
      id: p.split("/").at(-1),
      get: async () => store.snapshot(p),
      set: async (data, options) => {
        const batch = store.batch();
        batch.set(store.doc(p), data, options);
        await batch.commit();
      },
      collection: (name) => store.collection(`${p}/${name}`),
    };
  }
  snapshot(p) {
    const data = this.data.get(p);
    return {
      id: p.split("/").at(-1),
      ref: this.doc(p),
      exists: !!data,
      data: () => data,
      get: (k) => data?.[k],
    };
  }
  collection(p) {
    const store = this;
    const filters = [];
    let max = Infinity;
    return {
      doc: (id) => store.doc(`${p}/${id ?? `generated-${++store.serial}`}`),
      where(k, op, v) {
        filters.push([k, op, v]);
        return this;
      },
      orderBy() {
        return this;
      },
      limit(n) {
        max = n;
        return this;
      },
      async get() {
        const docs = [...store.data.keys()]
          .filter(
            (k) =>
              k.startsWith(p + "/") &&
              k.split("/").length === p.split("/").length + 1,
          )
          .map((k) => store.snapshot(k))
          .filter((d) => filters.every(([k, op, v]) => op === "array-contains" ? d.get(k)?.includes(v) : d.get(k) === v))
          .slice(0, max);
        return { docs, size: docs.length };
      },
      count() {
        return {
          get: async () => ({
            data: () => ({
              count: [...store.data.keys()].filter(
                (k) =>
                  k.startsWith(p + "/") &&
                  k.split("/").length === p.split("/").length + 1,
              ).length,
            }),
          }),
        };
      },
    };
  }
  batch() {
    const ops = [];
    const store = this;
    return {
      get: (ref) => ref.get(),
      set: (ref, data, opt) => ops.push([ref, data, opt]),
      create: (ref, data) => ops.push([ref, data, { create: true }]),
      update: (ref, data) => ops.push([ref, data, { merge: true }]),
      delete: ref => ops.push([ref, {}, { delete: true }]),
      async commit() {
        for (const [ref, , opt] of ops)
          if (opt?.create && store.data.has(ref.path))
            throw new Error("Already exists");
        for (const [ref, data, opt] of ops)
          if (opt?.delete) store.data.delete(ref.path);
          else store.data.set(
            ref.path,
            merge(opt?.merge ? (store.data.get(ref.path) ?? {}) : {}, data),
          );
      },
    };
  }
  async runTransaction(fn) {
    const tx = this.batch();
    const response = await fn(tx);
    await tx.commit();
    return response;
  }
}
const project = {
  studentId: "lead",
  memberIds: ["lead", "partner"],
  supervisorId: "sup",
  department: "Computer Science",
  title: "Project title",
  topicStatus: "approved",
  chapterStatuses: Array(5).fill("not_started"),
  milestoneStatus: "on_track",
  finalApproved: false,
  progressPct: 0,
  ticketsLast30Days: 0,
  status: "active",
};
const student = (uid = "lead") => ({
  uid,
  role: "student",
  department: "Computer Science",
  name: uid,
});
const supervisor = () => ({
  uid: "sup",
  role: "supervisor",
  department: "Computer Science",
  name: "Lecturer",
});
const req = (body) =>
  new Request("http://localhost/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const params = { params: { projectId: "p", submissionId: "s" } };
const routes = {
  projects: require("../app/api/projects/route.ts"),
  patch: require("../app/api/projects/[projectId]/route.ts"),
  submit: require("../app/api/projects/[projectId]/submissions/route.ts"),
  review: require("../app/api/projects/[projectId]/submissions/[submissionId]/route.ts"),
  defence: require("../app/api/department/defence/route.ts"),
  comments: require("../app/api/projects/[projectId]/submissions/[submissionId]/comments/route.ts"),
  supervisors: require("../app/api/supervisors/route.ts"),
  activity: require("../app/api/projects/[projectId]/activity/route.ts"),
  login: require("../app/api/auth/student-login/route.ts"),
  matric: require("../app/api/auth/matric/route.ts"),
};
const upload = {
  title: "Chapter draft",
  kind: "chapter",
  chapterNumber: 1,
  storagePath: "projects/p/submissions/s/file.pdf",
  fileName: "file.pdf",
  fileSize: 1024,
};
beforeEach(() => {
  user = student();
  db = new Store({
    "projects/p": { ...project, chapterStatuses: [...project.chapterStatuses] },
    "users/lead": {
      role: "student",
      department: "Computer Science",
      displayName: "Lead",
      matricNumber: "F/HD/24/3211001",
      email: "lead@example.test",
    },
    "users/partner": {
      role: "student",
      department: "Computer Science",
      displayName: "Partner",
      matricNumber: "D/ND/24/3211002",
    },
    "users/sup": {
      role: "supervisor",
      department: "Computer Science",
      displayName: "Lecturer",
    },
    "matric_index/D_ND_24_3211002": { uid: "partner" },
    "matric_index/F_HD_24_3211001": { uid: "lead" },
  });
  passwordVerified = false;
  auth = {
    verifyIdToken: async () => {
      assert.ok(passwordVerified);
      return { uid: "lead", role: "student", department: "Computer Science" };
    },
    createCustomToken: async (uid) => `custom-${uid}`,
  };
});
test("matric formats cover all programmes and diplomas", () => {
  const { isMatricNumber, normalizeMatricNumber } = require("../lib/matric.ts");
  for (const program of ["F", "D", "P"])
    for (const diploma of ["ND", "HD"])
      assert.ok(isMatricNumber(`${program}/${diploma}/24/3211001`));
  assert.equal(
    normalizeMatricNumber(" p / hd / 24 / 3211001 "),
    "P/HD/24/3211001",
  );
  for (const bad of [
    "X/HD/24/3211001",
    "F/BSC/24/3211001",
    "F/HD/2024/3211001",
    "F/HD/24/123",
  ])
    assert.equal(isMatricNumber(bad), false);
});
test("supervisor directory contains only the signed-in department", async () => {
  db.data.set("users/other", {
    role: "supervisor",
    department: "Other",
    displayName: "Other",
  });
  const res = await routes.supervisors.GET();
  assert.deepEqual((await res.json()).supervisors, [
    { id: "sup", displayName: "Lecturer" },
  ]);
});
test("student creates topic and team, with notifications and dashboard stats", async () => {
  const res = await routes.projects.POST(
    req({
      supervisorId: "sup",
      title: "A new project topic",
      partnerMatricNumbers: ["D/ND/24/3211002"],
    }),
  );
  assert.equal(res.status, 200);
  const id = (await res.json()).projectId;
  assert.equal(db.data.get(`projects/${id}`).topicStatus, "pending");
  assert.deepEqual(db.data.get(`projects/${id}`).memberIds, [
    "lead",
    "partner",
  ]);
  assert.equal(db.data.get("users/partner").projectId, id);
  assert.ok(
    [...db.data.keys()].some((k) =>
      k.startsWith("users/partner/notifications/"),
    ),
  );
  assert.equal(
    db.data.get("dashboard_stats/sup").byMilestoneStatus.on_track,
    1,
  );
});
test("cross-department supervisor and assigned partner are rejected", async () => {
  db.data.get("users/sup").department = "Other";
  assert.equal(
    (
      await routes.projects.POST(
        req({ supervisorId: "sup", title: "A new project topic" }),
      )
    ).status,
    409,
  );
  db.data.get("users/sup").department = "Computer Science";
  db.data.get("users/partner").projectId = "existing";
  assert.equal(
    (
      await routes.projects.POST(
        req({
          supervisorId: "sup",
          title: "A new project topic",
          partnerMatricNumbers: ["D/ND/24/3211002"],
        }),
      )
    ).status,
    409,
  );
});
test("partners have upload and download access; unrelated student does not", async () => {
  const access = require("../lib/server/project-access.ts");
  assert.ok(await access.canUploadSubmission(student("partner"), "p"));
  assert.ok(await access.canReadProject(student("partner"), "p"));
  assert.equal(await access.canReadProject(student("outsider"), "p"), false);
});
for (const status of ["pending", "approved", "declined"])
  test(`supervisor can set topic ${status} and notify team`, async () => {
    user = supervisor();
    assert.equal(
      (await routes.patch.PATCH(req({ topicStatus: status }), params)).status,
      200,
    );
    assert.equal(db.data.get("projects/p").topicStatus, status);
    assert.ok(
      [...db.data.keys()].some((k) =>
        k.startsWith("users/partner/notifications/"),
      ),
    );
  });
test("students cannot decide topic or fabricate progress", async () => {
  assert.equal(
    (await routes.patch.PATCH(req({ topicStatus: "approved" }), params)).status,
    403,
  );
  assert.equal(
    (await routes.patch.PATCH(req({ progressPct: 100 }), params)).status,
    400,
  );
  assert.equal(db.data.get("projects/p").progressPct, 0);
});
test("only lead can revise declined topic", async () => {
  db.data.get("projects/p").topicStatus = "declined";
  user = student("partner");
  assert.equal(
    (
      await routes.patch.PATCH(
        req({ topicRevision: "Revised valid topic" }),
        params,
      )
    ).status,
    400,
  );
  user = student();
  assert.equal(
    (
      await routes.patch.PATCH(
        req({ topicRevision: "Revised valid topic" }),
        params,
      )
    ).status,
    200,
  );
  assert.equal(db.data.get("projects/p").topicStatus, "pending");
});
test("partner can submit chapters; pending topic blocks chapter upload", async () => {
  user = student("partner");
  assert.equal((await routes.submit.POST(req(upload), params)).status, 200);
  assert.equal(db.data.get("projects/p").chapterStatuses[0], "in_review");
  db.data.get("projects/p").topicStatus = "pending";
  assert.equal((await routes.submit.POST(req(upload), params)).status, 409);
});
test("legacy project without topic status remains submittable", async () => {
  delete db.data.get("projects/p").topicStatus;
  assert.equal((await routes.submit.POST(req(upload), params)).status, 200);
});
test("empty or partial chapter arrays cannot bypass final submission gate", async () => {
  for (const stages of [[], ["approved"], Array(5).fill("not_started")]) {
    db.data.get("projects/p").chapterStatuses = stages;
    assert.equal(
      (await routes.submit.POST(req({ ...upload, kind: "final" }), params))
        .status,
      409,
    );
  }
});
test("five chapters, feedback, grades and final approval persist correctly", async () => {
  for (let i = 1; i <= 5; i++) {
    user = student("partner");
    const response = await routes.submit.POST(
      req({ ...upload, chapterNumber: i }),
      params,
    );
    assert.equal(response.status, 200);
    const submissionId = (await response.json()).submissionId;
    user = supervisor();
    assert.equal(
      (
        await routes.review.PATCH(
          req({ status: "approved", feedback: "Clear structure", revisionDueDate: "2026-12-01" }),
          { params: { projectId: "p", submissionId } },
        )
      ).status,
      200,
    );
    assert.equal(
      db.data.get(`projects/p/submissions/${submissionId}`).reviewFeedback,
      "Clear structure",
    );
    assert.equal(db.data.get("projects/p").progressPct, i * 20);
  }
  user = student();
  const final = await routes.submit.POST(
    req({ ...upload, kind: "final" }),
    params,
  );
  assert.equal(final.status, 200);
  user = supervisor();
  assert.equal(
    (
      await routes.review.PATCH(req({ status: "approved", grade: 80 }), {
        params: {
          projectId: "p",
          submissionId: (await final.json()).submissionId,
        },
      })
    ).status,
    200,
  );
  assert.equal(db.data.get("projects/p").finalApproved, true);
});
test("rejected final review leaves no partial writes", async () => {
  db.data.set("projects/p/submissions/s", {
    kind: "final",
    status: "pending_review",
    title: "Final",
  });
  user = supervisor();
  assert.equal(
    (await routes.review.PATCH(req({ status: "approved" }), params)).status,
    409,
  );
  assert.equal(
    db.data.get("projects/p/submissions/s").status,
    "pending_review",
  );
});
test("old chapter review cannot overwrite newer submission stage", async () => {
  db.data.set("projects/p/submissions/s", {
    kind: "chapter",
    chapterNumber: 1,
    status: "pending_review",
    title: "Old",
  });
  db.data.get("projects/p").latestChapterSubmissionIds = { 1: "newer" };
  user = supervisor();
  assert.equal(
    (await routes.review.PATCH(req({ status: "approved" }), params)).status,
    409,
  );
});
test("invalid grades and feedback are rejected", async () => {
  user = supervisor();
  for (const review of [{ grade: 101 }, { grade: -1 }, { feedback: 55 }])
    assert.equal(
      (
        await routes.review.PATCH(
          req({ status: "approved", ...review }),
          params,
        )
      ).status,
      400,
    );
});
for (const status of ["approved", "declined"])
  test(`extension can be requested and ${status}`, async () => {
    const initial = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    db.data.get("projects/p").proposalStatus = "approved";
    db.data.get("projects/p").stageDeadlines = { chapter1: initial, proposal: initial };
    const requested = new Date(Date.now() + 10 * 86400000)
      .toISOString()
      .slice(0, 10);
    assert.equal(
      (
        await routes.patch.PATCH(
          req({ extensionRequestedUntil: requested, extensionStage: "chapter1", extensionReason: "More research time" }),
          params,
        )
      ).status,
      200,
    );
    user = supervisor();
    assert.equal(
      (
        await routes.patch.PATCH(
          req({
            extensionStatus: status,
            extensionDecisionNote: "Decision note",
          }),
          params,
        )
      ).status,
      200,
    );
    assert.equal(db.data.get("projects/p").extensionStatus, status);
    assert.equal(db.data.get("projects/p").extensionReason, "More research time");
    assert.equal(db.data.get("projects/p").stageDeadlines.proposal, initial);
    assert.equal(
      db.data.get("projects/p").stageDeadlines.chapter1,
      status === "approved" ? requested : initial,
    );
  });
test("invalid dates and student extension decisions are denied", async () => {
  db.data.get("projects/p").stageDeadlines = { proposal: "2026-01-01" };
  for (const date of ["2026-02-31", "2000-01-01", "bad"])
    assert.equal(
      (await routes.patch.PATCH(req({ extensionRequestedUntil: date, extensionStage: "proposal", extensionReason: "More time" }), params))
        .status,
      400,
    );
  assert.equal(
    (await routes.patch.PATCH(req({ extensionStatus: "approved" }), params))
      .status,
    400,
  );
});
test("the assigned supervisor sets deadlines in approval and calendar order", async () => {
  const stages = ["proposal", "chapter1", "chapter2", "chapter3", "chapter4", "chapter5"];
  const patch = (stage, date) => routes.patch.PATCH(req({ stageDeadline: { stage, date } }), params);
  assert.equal((await patch("proposal", "2027-01-01")).status, 403);
  user = { ...supervisor(), uid: "other" };
  assert.equal((await patch("chapter1", "2027-01-01")).status, 403);
  user = supervisor();
  assert.equal((await patch("chapter1", "2027-02-30")).status, 400);
  for (const [index, stage] of stages.entries()) {
    const date = `2027-01-0${index + 2}`;
    if (index > 0) {
      assert.equal((await patch(stage, date)).status, 409);
      const current = db.data.get("projects/p");
      if (index === 1) current.proposalStatus = "approved";
      else {
        current.chapterStatuses ??= Array(5).fill("not_started");
        current.chapterStatuses[index - 2] = "approved";
      }
      assert.equal((await patch(stage, "2027-01-01")).status, 409);
    }
    assert.equal((await patch(stage, date)).status, 200);
    assert.equal(db.data.get("projects/p").stageDeadlines[stage], date);
  }
  assert.equal((await patch("chapter5", null)).status, 200);
  assert.equal(db.data.get("projects/p").stageDeadlines.chapter5, null);
});

test("legacy deadlines stay hidden until the stage is unlocked and its date is in order", () => {
  const { activeStageDeadline } = require("../lib/project-stages.ts");
  const project = db.data.get("projects/p");
  project.proposalStatus = "approved";
  project.chapterStatuses = ["approved", "not_started", "not_started", "not_started", "not_started"];
  project.stageDeadlines = { proposal: "2027-01-01", chapter2: "2027-01-08", chapter3: "2027-01-07" };
  assert.equal(activeStageDeadline(project, "chapter2"), "2027-01-08");
  assert.equal(activeStageDeadline(project, "chapter3"), null);
  project.chapterStatuses[1] = "approved";
  assert.equal(activeStageDeadline(project, "chapter3"), null);
  project.stageDeadlines.chapter3 = "2027-01-08";
  assert.equal(activeStageDeadline(project, "chapter3"), "2027-01-08");
});

test("project topics use readable title case and preserve common acronyms", () => {
  const { formatProjectTitle } = require("../lib/project-title.ts");
  for (const title of ["design and implementation of a smart city.", "DESIGN AND IMPLEMENTATION OF A SMART CITY."]) {
    assert.equal(formatProjectTitle(title), "Design and Implementation of a Smart City.");
  }
  assert.equal(formatProjectTitle("  USING   IOT AND AI: A GUIDE FOR YABATECH "), "Using IoT and AI: A Guide for YABATECH");
});

test("extension requires an assigned stage deadline and a nonempty reason", async () => {
  const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const patch = (reason) => routes.patch.PATCH(req({ extensionStage: "proposal", extensionReason: reason, extensionRequestedUntil: date }), params);
  assert.equal((await patch("More time")).status, 400);
  db.data.get("projects/p").stageDeadlines = { proposal: "2020-01-01" };
  assert.equal((await patch("  ")).status, 400);
  assert.equal((await patch("More time")).status, 200);
});

test("submitted and approved stages stop surfacing deadlines without erasing them", async () => {
  const { activeStageDeadline, currentStage, stageNeedsSubmission } = require("../lib/project-stages.ts");
  const project = db.data.get("projects/p");
  const deadline = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const requested = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  project.proposalStatus = "approved";
  project.stageDeadlines = { proposal: deadline, chapter1: deadline };
  project.chapterStatuses = ["in_review", "not_started", "not_started", "not_started", "not_started"];
  const request = () => routes.patch.PATCH(req({ extensionStage: "chapter1", extensionReason: "More time", extensionRequestedUntil: requested }), params);
  assert.equal(activeStageDeadline(project, "proposal"), null);
  assert.equal(currentStage(project).deadline, null);
  assert.equal((await request()).status, 400);
  project.chapterStatuses[0] = "changes_requested";
  assert.equal(currentStage(project).deadline, deadline);
  assert.equal((await request()).status, 200);
  const updated = db.data.get("projects/p");
  updated.chapterStatuses = Array(5).fill("approved");
  delete updated.proposalStatus;
  assert.equal(stageNeedsSubmission(updated, "proposal"), false);
  assert.equal(activeStageDeadline(updated, "chapter1"), null);
  user = supervisor();
  assert.equal((await routes.patch.PATCH(req({ extensionStatus: "approved" }), params)).status, 409);
  assert.equal((await routes.patch.PATCH(req({ extensionStatus: "declined" }), params)).status, 200);
  assert.equal(db.data.get("projects/p").stageDeadlines.chapter1, deadline);
});

test("chapter approval clears its extension and the next chapter can request its own", async () => {
  const { stageExtensionStatus } = require("../lib/project-stages.ts");
  const project = db.data.get("projects/p");
  const date = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  Object.assign(project, {
    proposalStatus: "approved",
    chapterStatuses: ["changes_requested", "not_started", "not_started", "not_started", "not_started"],
    stageDeadlines: { chapter1: date(3), chapter2: date(5) },
    extensionStage: "chapter1",
    extensionStatus: "approved",
    extensionReason: "Delay with printing",
    extensionRequestedUntil: date(3),
  });
  assert.equal(stageExtensionStatus(project, "chapter1"), "approved");
  assert.equal(stageExtensionStatus(project, "chapter2"), null);
  db.data.set("projects/p/submissions/s", { title: "Chapter One", kind: "chapter", chapterNumber: 1, status: "changes_requested" });
  user = supervisor();
  assert.equal((await routes.review.PATCH(req({ status: "approved" }), params)).status, 200);
  const updated = db.data.get("projects/p");
  assert.equal(updated.extensionStatus, null);
  assert.equal(updated.extensionStage, null);
  assert.equal(updated.stageDeadlines.chapter1, date(3));
  user = student();
  assert.equal((await routes.patch.PATCH(req({ extensionStage: "chapter2", extensionRequestedUntil: date(8), extensionReason: "More time" }), params)).status, 200);
  user = supervisor();
  assert.equal((await routes.patch.PATCH(req({ extensionStage: "chapter1", extensionStatus: "approved" }), params)).status, 409);
  assert.equal(stageExtensionStatus(db.data.get("projects/p"), "chapter2"), "pending");
});

test("only the project lead can add and remove departmental partners", async () => {
  const p = db.data.get("projects/p");
  p.memberIds = ["lead"];
  p.studentName = "Lead";
  const change = (partners) => routes.patch.PATCH(req({ partners }), params);
  user = student("outsider");
  assert.equal((await change({ addPartner: "D/ND/24/3211002" })).status, 403);
  user = student();
  db.data.get("users/partner").department = "Other";
  assert.equal((await change({ addPartner: "D/ND/24/3211002" })).status, 409);
  db.data.get("users/partner").department = "Computer Science";
  assert.equal((await change({ addPartner: "D/ND/24/3211002" })).status, 200);
  assert.deepEqual(db.data.get("projects/p").memberIds, ["lead", "partner"]);
  assert.equal(db.data.get("users/partner").projectId, "p");
  user = student("partner");
  assert.equal((await change({ removePartner: "partner" })).status, 403);
  assert.equal((await routes.activity.GET(null, params)).status, 200);
  user = student();
  assert.equal((await change({ removePartner: "partner" })).status, 200);
  assert.deepEqual(db.data.get("projects/p").memberIds, ["lead"]);
  assert.equal(db.data.get("users/partner").projectId, null);
  user = student("partner");
  assert.equal((await routes.activity.GET(null, params)).status, 403);
});

test("activity is readable by partner and denied to outsiders", async () => {
  user = student("partner");
  assert.equal((await routes.activity.GET(null, params)).status, 200);
  user = student("outsider");
  assert.equal((await routes.activity.GET(null, params)).status, 403);
});
test("matric login verifies Firebase password before minting custom token", async () => {
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "test-only-public-key";
  const previous = global.fetch;
  global.fetch = async (url, options) => {
    assert.ok(url.startsWith("https://identitytoolkit.googleapis.com/"));
    assert.equal(JSON.parse(options.body).password, "correct-password");
    passwordVerified = true;
    return Response.json({ idToken: "verified-token" });
  };
  try {
    const res = await routes.login.POST(
      req({ matricNumber: "f/hd/24/3211001", password: "correct-password" }),
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).customToken, "custom-lead");
  } finally {
    global.fetch = previous;
  }
});
test("wrong password or staff matric profile cannot produce token", async () => {
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "test-only-public-key";
  const previous = global.fetch;
  global.fetch = async () => Response.json({}, { status: 400 });
  try {
    assert.equal(
      (
        await routes.login.POST(
          req({ matricNumber: "F/HD/24/3211001", password: "wrong" }),
        )
      ).status,
      401,
    );
    db.data.get("users/lead").role = "supervisor";
    assert.equal(
      (
        await routes.login.POST(
          req({ matricNumber: "F/HD/24/3211001", password: "wrong" }),
        )
      ).status,
      401,
    );
  } finally {
    global.fetch = previous;
  }
});
test("existing student adds matric; duplicate identifiers are denied", async () => {
  delete db.data.get("users/lead").matricNumber;
  assert.equal(
    (await routes.matric.POST(req({ matricNumber: "P/ND/25/3211999" }))).status,
    200,
  );
  assert.equal(db.data.get("matric_index/P_ND_25_3211999").uid, "lead");
  user = student("partner");
  delete db.data.get("users/partner").matricNumber;
  assert.equal(
    (await routes.matric.POST(req({ matricNumber: "P/ND/25/3211999" }))).status,
    409,
  );
});

test("YABATECH logo remains public without a session", () => {
  const { NextRequest } = require("next/server");
  const { middleware } = require("../middleware.ts");
  const response = middleware(new NextRequest("https://project-supervision-system.vercel.app/yabatech-logo.png"));
  assert.equal(response.headers.get("x-middleware-next"), "1");
  assert.equal(response.headers.get("location"), null);
});

test("proposal scheduling persists independently of the historical defence date", async () => {
  user = supervisor();
  db.data.get("projects/p").defenseDate = "2027-03-01";
  const res = await routes.patch.PATCH(req({ proposalDate: "2026-11-12" }), params);
  assert.equal(res.status, 200);
  assert.equal(db.data.get("projects/p").proposalDate, "2026-11-12");
  assert.equal(db.data.get("projects/p").defenseDate, "2027-03-01");
  assert.equal((await routes.patch.PATCH(req({ proposalDate: null }), params)).status, 200);
  assert.equal(db.data.get("projects/p").proposalDate, null);
});
test("invalid proposal dates and student schedule writes do not persist", async () => {
  assert.equal((await routes.patch.PATCH(req({ proposalDate: "2026-11-12" }), params)).status, 400);
  user = supervisor();
  for (const proposalDate of ["2026-02-30", "not-a-date", 17, ""]) {
    assert.equal((await routes.patch.PATCH(req({ proposalDate }), params)).status, 400);
  }
  assert.equal(db.data.get("projects/p").proposalDate, undefined);
});
test("email-free student provisioning stores an internal auth identifier and unique matric index", async () => {
  const { studentAuthEmail } = require("../lib/matric.ts");
  const provision = require("../app/api/auth/provision/route.ts");
  const matricNumber = "P/ND/26/3999007";
  auth.verifyIdToken = async () => ({ uid: "newstudent", email: studentAuthEmail(matricNumber) });
  let claims;
  auth.setCustomUserClaims = async (uid, value) => { assert.equal(uid, "newstudent"); claims = value; };
  const res = await provision.POST(req({ idToken: "valid", role: "student", department: "Computer Science", displayName: "New Student", matricNumber }));
  assert.equal(res.status, 200);
  const profile = db.data.get("users/newstudent");
  assert.equal(profile.email, "");
  assert.equal(profile.authEmail, studentAuthEmail(matricNumber));
  assert.equal(db.data.get("matric_index/P_ND_26_3999007").uid, "newstudent");
  assert.equal(claims.role, "student");
});
test("email-free student matric login verifies password against the internal auth identifier", async () => {
  const { studentAuthEmail } = require("../lib/matric.ts");
  const profile = db.data.get("users/lead");
  profile.email = "";
  profile.authEmail = studentAuthEmail(profile.matricNumber);
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "test-only-public-key";
  const previous = global.fetch;
  global.fetch = async (_, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.email, profile.authEmail);
    assert.equal(body.password, "correct-password");
    passwordVerified = true;
    return Response.json({ idToken: "verified" });
  };
  try {
    const res = await routes.login.POST(req({ matricNumber: profile.matricNumber, password: "correct-password" }));
    assert.equal(res.status, 200);
    assert.equal((await res.json()).customToken, "custom-lead");
  } finally { global.fetch = previous; }
});

test("uploads use the project topic and automatically enter pending review", async () => {
  const res = await routes.submit.POST(req({ ...upload, title: undefined }), params);
  assert.equal(res.status, 200);
  const sub = db.data.get(`projects/p/submissions/${(await res.json()).submissionId}`);
  assert.equal(sub.title, project.title);
  assert.equal(sub.status, "pending_review");
});
test("pending is automatic and cannot be chosen as a supervisor review outcome", async () => {
  user = supervisor();
  const res = await routes.review.PATCH(req({ status: "pending_review" }), params);
  assert.equal(res.status, 400);
});
test("proposal and chapter reviews cannot award an early grade", async () => {
  user = supervisor();
  for (const kind of ["proposal", "chapter", "revision", "final"]) {
    db.data.set("projects/p/submissions/s", { kind, chapterNumber: 1, status: "pending_review" });
    const res = await routes.review.PATCH(req({ status: "changes_requested", grade: 65 }), params);
    assert.equal(res.status, 409);
    assert.equal(db.data.get("projects/p/submissions/s").grade, undefined);
  }
});
test("feedback and revision date persist for student readers and invalid dates do not write", async () => {
  user = supervisor();
  db.data.set("projects/p/submissions/s", { title: "Proposal", kind: "proposal", status: "pending_review" });
  assert.equal((await routes.review.PATCH(req({ status: "changes_requested", feedback: "Expand the methodology", revisionDueDate: "2026-02-30" }), params)).status, 400);
  assert.equal(db.data.get("projects/p/submissions/s").reviewFeedback, undefined);
  const res = await routes.review.PATCH(req({ status: "changes_requested", feedback: "Expand the methodology", revisionDueDate: "2026-11-10" }), params);
  assert.equal(res.status, 200);
  const sub = db.data.get("projects/p/submissions/s");
  assert.equal(sub.reviewFeedback, "Expand the methodology");
  assert.equal(sub.revisionDueDate, "2026-11-10");
  assert.ok(sub.reviewedAt.toDate() instanceof Date);
});
test("document navigation authorises the supervisor and members, supports download, and rejects outsiders", async () => {
  const route = require("../app/api/projects/[projectId]/submissions/[submissionId]/file/route.ts");
  const { NextRequest } = require("next/server");
  db.data.set("projects/p/submissions/s", { storagePath: "projects/p/submissions/s/file.docx", fileName: "chapter-one.docx" });
  user = supervisor();
  const res = await route.GET(new NextRequest("http://localhost/file?download=1"), params);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "https://storage.example.test/signed-file");
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  assert.equal(signedFiles.at(-1)[2], "chapter-one.docx");
  user = student("partner");
  assert.equal((await route.GET(new NextRequest("http://localhost/file"), params)).status, 303);
  assert.equal(signedFiles.at(-1)[2], undefined);
  user = student("outsider");
  assert.equal((await route.GET(new NextRequest("http://localhost/file"), params)).status, 403);
  user = null;
  assert.equal((await route.GET(new NextRequest("http://localhost/file"), params)).status, 401);
});
test("document links cannot sign a different project's file", async () => {
  const route = require("../app/api/projects/[projectId]/submissions/[submissionId]/file/route.ts");
  const { NextRequest } = require("next/server");
  db.data.set("projects/p/submissions/s", { storagePath: "projects/other/submissions/s/file.pdf" });
  user = supervisor();
  assert.equal((await route.GET(new NextRequest("http://localhost/file"), params)).status, 400);
});

test("project students, assigned supervisors and departmental HODs can post submission comments", async () => {
  const submission = "projects/p/submissions/s";
  db.data.set(submission, { kind: "proposal", commentCount: 0 });
  const hod = { ...supervisor(), uid: "hod", role: "hod" };
  for (const author of [student("partner"), supervisor(), hod]) {
    user = author;
    const response = await routes.comments.POST(req({ body: "Please review this draft." }), params);
    assert.equal(response.status, 200);
    const { commentId } = await response.json();
    const comment = db.data.get(`${submission}/comments/${commentId}`);
    assert.equal(comment.authorId, author.uid);
    assert.equal(comment.authorRole, author.role);
  }
  user = { ...hod, department: "Other" };
  assert.equal((await routes.comments.POST(req({ body: "Outside the department" }), params)).status, 403);
  assert.equal(db.data.get(submission).commentCount, 3);
});

test("only an HOD can save the official defence schedule and members see only their own department", async () => {
  const schedule = { date: "2027-02-15", time: "09:30" };
  assert.equal((await routes.defence.PUT(req(schedule))).status, 403);
  user = { ...supervisor(), uid: "hod", role: "hod" };
  assert.equal((await routes.defence.PUT(req({ ...schedule, time: "25:00" }))).status, 400);
  assert.equal((await routes.defence.PUT(req({ ...schedule, department: "Other" }))).status, 200);
  user = student();
  assert.deepEqual(await (await routes.defence.GET()).json(), { schedule });
  user = { ...student(), department: "Other" };
  assert.deepEqual(await (await routes.defence.GET()).json(), { schedule: null });
  user = null;
  assert.equal((await routes.defence.GET()).status, 401);
});

test("official defence uses Lagos time and recalculates chapter targets when the HOD changes the date", () => {
  const { defenceInstant, expectedChapterProgress } = require("../lib/defence-schedule.ts");
  const { computeMilestoneStatus } = require("../lib/milestone.ts");
  const start = new Date("2027-01-01T08:30:00Z");
  const now = new Date("2027-01-21T08:30:00Z");
  const soon = defenceInstant({ date: "2027-02-10", time: "09:30" });
  const later = defenceInstant({ date: "2027-03-12", time: "09:30" });
  assert.equal(soon.toISOString(), "2027-02-10T08:30:00.000Z");
  assert.equal(expectedChapterProgress(start, soon, now), 40);
  assert.equal(expectedChapterProgress(start, later, now), 20);
  const input = { defenseDate: null, projectStartedAt: start, chapterProgress: 20,
    lastSubmissionDate: now, lastActivityDate: now, ticketsLast30Days: 1,
    finalApproved: false, now };
  assert.equal(computeMilestoneStatus({ ...input, officialDefenceAt: soon }).status, "stalled");
  assert.equal(computeMilestoneStatus({ ...input, officialDefenceAt: later }).status, "stalled");
  assert.equal(computeMilestoneStatus({ ...input, officialDefenceAt: soon, defenseDate: "2027-03-12" }).status, "stalled");
});

test("an already published legacy schedule makes incomplete projects Overdue immediately, regardless of decisions", async () => {
  db.data.set("department_defence/Computer%20Science", { date: "2099-02-15", time: "09:30" });
  assert.equal((await (await routes.patch.GET(req({}), params)).json()).status, "stalled");
  assert.equal(db.data.get("projects/p").milestoneStatus, "on_track");
  user = { ...supervisor(), uid: "hod", role: "hod" };
  const queue = require("../app/api/work-queue/route.ts");
  const work = await (await queue.GET()).json();
  assert.equal(work.overdue.length, 1);
  assert.equal(work.byMilestoneStatus.stalled, 1);
  user = student();
  assert.equal((await routes.submit.POST(req(upload), params)).status, 200);
  assert.equal(db.data.get("projects/p").submittedAfterStageDeadline, undefined);
  assert.equal(db.data.get("projects/p").milestoneStatus, "stalled");
  assert.equal(db.data.get("dashboard_stats/sup").overdueCount, 1);
  const submissionEntry = [...db.data.keys()].find(key => key.startsWith("projects/p/submissions/"));
  const submissionParams = { params: { projectId: "p", submissionId: submissionEntry.split("/").at(-1) } };
  user = supervisor();
  for (const status of ["changes_requested", "approved"]) {
    assert.equal((await routes.review.PATCH(req({ status }), submissionParams)).status, 200);
    assert.equal(db.data.get("projects/p").milestoneStatus, "stalled");
  }
  for (const topicStatus of ["pending", "declined", "approved"]) {
    assert.equal((await routes.patch.PATCH(req({ topicStatus }), params)).status, 200);
    assert.equal(db.data.get("projects/p").milestoneStatus, "stalled");
  }
  const response = await routes.patch.GET(req({}), params);
  assert.equal((await response.json()).status, "stalled");
  assert.equal(db.data.get("dashboard_stats/sup").overdueCount, 1);
});

test("new topics and topic revisions after publication are Overdue independently of topic decision", async () => {
  db.data.set("department_defence/Computer%20Science", { date: "2099-02-15", time: "09:30" });
  const response = await routes.projects.POST(req({ supervisorId: "sup", title: "A new project topic" }));
  assert.equal(response.status, 200);
  const { projectId } = await response.json();
  const projectParams = { params: { projectId } };
  const savedProject = () => db.data.get(`projects/${projectId}`);
  assert.equal(savedProject().milestoneStatus, "stalled");
  user = supervisor();
  for (const topicStatus of ["declined", "pending", "declined"]) {
    assert.equal((await routes.patch.PATCH(req({ topicStatus }), projectParams)).status, 200);
    assert.equal(savedProject().milestoneStatus, "stalled");
  }
  user = student();
  assert.equal((await routes.patch.PATCH(req({ topicRevision: "A revised valid topic" }), projectParams)).status, 200);
  assert.equal(savedProject().topicStatus, "pending");
  assert.equal(savedProject().milestoneStatus, "stalled");
});

test("a topic submitted before announcement becomes Overdue when defence is set, including during resubmission", async () => {
  const response = await routes.projects.POST(req({ supervisorId: "sup", title: "A new project topic" }));
  const { projectId } = await response.json();
  const projectParams = { params: { projectId } };
  const savedProject = () => db.data.get(`projects/${projectId}`);
  assert.equal(savedProject().milestoneStatus, "on_track");
  db.data.set("department_defence/Computer%20Science", { date: "2099-02-15", time: "09:30" });
  user = supervisor();
  assert.equal((await routes.patch.PATCH(req({ topicStatus: "declined" }), projectParams)).status, 200);
  assert.equal(savedProject().milestoneStatus, "stalled");
  user = student();
  assert.equal((await routes.patch.PATCH(req({ topicRevision: "A revised valid topic" }), projectParams)).status, 200);
  assert.equal(savedProject().milestoneStatus, "stalled");
});

test("no departmental defence: lagging against a missed stage is Behind, normal progress On Track", () => {
  const { computeMilestoneStatus } = require("../lib/milestone.ts");
  const now = new Date("2027-01-21T08:30:00Z");
  const baseline = { defenseDate: null, chapterProgress: 40, lastSubmissionDate: now,
    lastActivityDate: now, ticketsLast30Days: 0, finalApproved: false, now };
  assert.equal(computeMilestoneStatus(baseline).status, "on_track");
  assert.equal(computeMilestoneStatus({ ...baseline, actionableDeadline: "2027-01-15" }).status, "behind");
  assert.equal(computeMilestoneStatus({ ...baseline, actionableDeadline: "2027-01-15", waitingForReview: true }).status, "behind");
});

test("a late individual upload stays Overdue even before defence and after approval", async () => {
  const { isPastStageDeadline } = require("../lib/milestone.ts");
  assert.equal(isPastStageDeadline("2027-01-20", new Date("2027-01-20T22:59:59Z")), false);
  assert.equal(isPastStageDeadline("2027-01-20", new Date("2027-01-20T23:00:00Z")), true);
  db.data.get("projects/p").stageDeadlines = { chapter1: "2000-01-01" };
  const response = await routes.submit.POST(req(upload), params);
  assert.equal(response.status, 200);
  const { submissionId } = await response.json();
  const submission = db.data.get(`projects/p/submissions/${submissionId}`);
  assert.equal(submission.deadlineAtSubmission, "2000-01-01");
  assert.equal(submission.submittedAfterDeadline, true);
  assert.equal(db.data.get("projects/p").submittedAfterStageDeadline, true);
  user = supervisor();
  assert.equal((await routes.review.PATCH(req({ status: "approved" }), { params: { projectId: "p", submissionId } })).status, 200);
  assert.equal(db.data.get("projects/p").milestoneStatus, "stalled");
});

test("an extended revision deadline is evaluated at Lagos midnight, not the old stage deadline", async () => {
  db.data.get("projects/p").stageDeadlines = { chapter1: "2000-01-01" };
  db.data.get("projects/p").latestChapterSubmissionIds = { 1: "old" };
  db.data.set("projects/p/submissions/old", { chapterNumber: 1, status: "changes_requested", revisionDueDate: "2099-01-02" });
  const response = await routes.submit.POST(req({ ...upload, kind: "revision" }), params);
  assert.equal(response.status, 200);
  const { submissionId } = await response.json();
  const submission = db.data.get(`projects/p/submissions/${submissionId}`);
  assert.equal(submission.deadlineAtSubmission, "2099-01-02");
  assert.equal(submission.submittedAfterDeadline, false);
  assert.equal(db.data.get("projects/p").milestoneStatus, "on_track");
});

test("assigned supervisor can set or clear a project defence date after final approval", async () => {
  const change = (defenseDate) => routes.patch.PATCH(req({ defenseDate }), params);
  const project = db.data.get("projects/p");
  user = supervisor();
  project.finalApproved = false;
  assert.equal((await change("2027-02-15")).status, 409);
  user = student();
  project.finalApproved = true;
  project.status = "approved";
  assert.equal((await change("2027-02-15")).status, 403);
  user = { ...supervisor(), uid: "other" };
  assert.equal((await change("2027-02-15")).status, 403);
  user = supervisor();
  assert.equal((await change("2027-02-30")).status, 400);
  project.milestoneStatus = "on_track";
  project.chapterStatuses = Array(5).fill("approved");
  project.chapterStatuses[4] = "in_review";
  assert.equal((await change("2027-02-15")).status, 409);
  project.chapterStatuses[4] = "approved";
  project.milestoneStatus = "stalled";
  project.submittedAfterStageDeadline = true;
  assert.equal((await change("2027-02-15")).status, 200);
  db.data.get("projects/p").status = "submitted";
  assert.equal((await change("2027-02-15")).status, 409);
  db.data.get("projects/p").status = "approved";
  assert.equal((await change("2027-02-15")).status, 200);
  assert.equal(db.data.get("projects/p").defenseDate, "2027-02-15");
  assert.equal(db.data.get("projects/p").milestoneStatus, "stalled");
  assert.deepEqual(await (await routes.defence.GET()).json(), { schedule: null });
  assert.equal((await change(null)).status, 200);
  assert.equal(db.data.get("projects/p").defenseDate, null);
});

test("PDF highlights are validated, tied to the version and editable only by their author", async () => {
  const version = "projects/p/submissions/s";
  db.data.set(version, { fileName: "chapter.pdf", commentCount: 0 });
  const mark = { page: 1, x: .2, y: .3, width: .4, height: .1, colour: "yellow" };
  user = supervisor();
  assert.equal((await routes.comments.POST(req({ body: "Clarify this section.", mark: { ...mark, x: .95 } }), params)).status, 400);
  const posted = await routes.comments.POST(req({ body: "Clarify this section.", mark }), params);
  assert.equal(posted.status, 200);
  const { commentId } = await posted.json();
  const ref = `${version}/comments/${commentId}`;
  assert.deepEqual(db.data.get(ref).mark, mark);
  const patch = { commentId, body: "Add one example.", colour: "blue" };
  user = student();
  assert.equal((await routes.comments.PATCH(req(patch), params)).status, 403);
  user = supervisor();
  assert.equal((await routes.comments.PATCH(req(patch), params)).status, 200);
  assert.deepEqual(db.data.get(ref).mark, { ...mark, colour: "blue" });
  assert.equal(db.data.get(ref).body, "Add one example.");
  const { PDF_COLOURS, highlightColour, isPdfMark } = require("../lib/pdf-mark.ts");
  assert.deepEqual(PDF_COLOURS, ["yellow", "green", "blue", "red", "orange", "purple", "teal"]);
  const legacy = { ...mark, colour: "pink" };
  assert.equal(isPdfMark(legacy), true);
  assert.equal(highlightColour(legacy.colour), "red");
  db.data.get(ref).mark = legacy;
  assert.equal((await routes.comments.PATCH(req({ ...patch, colour: "red" }), params)).status, 200);
  assert.equal(db.data.get(ref).mark.colour, "red");
});

test("designated HOD removal is department-scoped, audited, and preserves project records", async () => {
  const route = require("../app/api/department/members/[uid]/route.ts");
  const directory = require("../app/api/department/members/route.ts");
  const before = process.env.YCT_ROSTER_MANAGER_UIDS;
  const deleteProfile = uid => route.DELETE(req({}), { params: { uid } });
  const projectBefore = db.data.get("projects/p");
  const authOperations = [];
  auth.updateUser = async (uid, patch) => authOperations.push([uid, patch.disabled]);
  auth.revokeRefreshTokens = async uid => authOperations.push([uid, "revoked"]);

  try {
    process.env.YCT_ROSTER_MANAGER_UIDS = "trusted-hod";
    user = { uid: "public-hod", role: "hod", department: "Computer Science" };
    assert.equal((await deleteProfile("lead")).status, 403);
    assert.equal((await directory.GET()).status, 403);

    user = { uid: "trusted-hod", role: "hod", department: "Computer Science" };
    db.data.set("users/another-hod", { role: "hod", department: "Computer Science" });
    db.data.set("users/foreign", { role: "student", department: "Civil Engineering" });
    db.data.set("users/unused-staff", { role: "supervisor", department: "Computer Science" });
    assert.equal((await deleteProfile("foreign")).status, 404);
    assert.equal((await deleteProfile("another-hod")).status, 404);
    assert.equal((await deleteProfile("sup")).status, 409, "reassign current projects first");
    assert.equal((await deleteProfile("lead")).status, 409, "a shared project cannot be archived implicitly");
    db.data.set("users/single", { role: "student", department: "Computer Science", projectId: "single-project" });
    db.data.set("projects/single-project", { ...project, studentId: "single", memberIds: ["single"] });
    assert.equal((await deleteProfile("single")).status, 200);
    assert.equal((await deleteProfile("unused-staff")).status, 200);

    assert.equal(db.data.get("users/single").deactivated, true);
    assert.equal(db.data.has("projects/single-project"), false);
    assert.equal(db.data.get("removed_projects/single-project").project.studentId, "single");
    assert.equal(db.data.get("dashboard_stats/unused-staff").deactivated, true);
    assert.equal(db.data.get("projects/p"), projectBefore);
    assert.equal(db.data.get("matric_index/F_HD_24_3211001").uid, "lead");
    assert.deepEqual(authOperations, [["single", true], ["single", "revoked"], ["unused-staff", true], ["unused-staff", "revoked"]]);
    const audit = [...db.data.entries()].filter(([id]) => id.startsWith("department_roster_audit/"));
    assert.equal(audit.length, 3);
    assert.equal(audit.filter(([, row]) => row.actorId === "trusted-hod" && row.action === "profile_removed").length, 2);

    assert.equal((await deleteProfile("single")).status, 200, "retry is safe");
    assert.equal([...db.data.keys()].filter(id => id.startsWith("department_roster_audit/")).length, 3);
    const { members } = await (await directory.GET()).json();
    assert.deepEqual(members.map(member => member.id).sort(), ["lead", "partner", "sup"]);
  } finally {
    if (before === undefined) delete process.env.YCT_ROSTER_MANAGER_UIDS;
    else process.env.YCT_ROSTER_MANAGER_UIDS = before;
  }
});

test("unassignment keeps work and account intact and lets only the designated HOD reassign", async () => {
  const route = require("../app/api/projects/[projectId]/reassignment/route.ts");
  const queue = require("../app/api/work-queue/route.ts");
  const remove = require("../app/api/department/members/[uid]/route.ts");
  const previous = process.env.YCT_ROSTER_MANAGER_UIDS;
  const send = id => route.POST(req({ intent: "unassign", expectedStudentId: id }), params);
  const reassign = id => route.POST(req({ supervisorId: id, expectedSupervisorId: "" }), params);
  try {
    process.env.YCT_ROSTER_MANAGER_UIDS = "trusted-hod";
    db.data.set("users/lead", { ...db.data.get("users/lead"), projectId: "p", supervisorId: "sup" });
    const chapter = { kind: "chapter", chapterNumber: 1, version: 1, status: "approved" };
    db.data.set("projects/p/submissions/chapter1", chapter);
    user = student();
    assert.equal((await send("lead")).status, 403);
    user = { ...supervisor(), uid: "other-supervisor" };
    assert.equal((await send("lead")).status, 403);
    user = supervisor();
    assert.equal((await send("partner")).status, 409);
    assert.equal((await send("lead")).status, 409, "do not detach students from shared projects");
    assert.equal((await remove.DELETE(req({}), { params: { uid: "lead" } })).status, 403);
    db.data.set("projects/p", { ...db.data.get("projects/p"), memberIds: ["lead"] });
    assert.deepEqual(await (await send("lead")).json(), { status: "unassigned" });
    assert.equal((await send("lead")).status, 403, "repeat cannot remove or move anything");
    assert.equal(db.data.get("users/lead").deactivated, undefined);
    assert.equal(db.data.get("users/lead").projectId, "p");
    assert.equal(db.data.get("users/lead").supervisorId, "");
    assert.equal(db.data.get("projects/p").supervisorId, "");
    assert.deepEqual(db.data.get("projects/p/submissions/chapter1"), chapter);
    assert.equal((await (await queue.GET()).json()).active.some(p => p.id === "p"), false);
    assert.equal([...db.data.values()].filter(row => row.action === "supervisor_unassigned").length, 1);

    db.data.set("users/incoming", { role: "supervisor", department: "Computer Science", displayName: "Incoming" });
    user = { uid: "public-hod", role: "hod", department: "Computer Science" };
    assert.equal((await reassign("incoming")).status, 409);
    user = { uid: "trusted-hod", role: "hod", department: "Computer Science" };
    assert.deepEqual((await (await queue.GET()).json()).unassignedProjects.map(row => row.id), ["p"]);
    assert.equal((await route.GET(req({}), params)).status, 200);
    assert.equal((await reassign("incoming")).status, 200);
    assert.equal(db.data.get("users/lead").supervisorId, "incoming");
    assert.deepEqual(db.data.get("projects/p/submissions/chapter1"), chapter);
    assert.deepEqual((await (await queue.GET()).json()).unassignedProjects, []);
  } finally {
    if (previous === undefined) delete process.env.YCT_ROSTER_MANAGER_UIDS;
    else process.env.YCT_ROSTER_MANAGER_UIDS = previous;
  }
});

test("direct reassignment requires designated HOD and never selects a removed supervisor", async () => {
  const route = require("../app/api/projects/[projectId]/reassignment/route.ts");
  const before = process.env.YCT_ROSTER_MANAGER_UIDS;
  const move = id => route.POST(req({ supervisorId: id, expectedSupervisorId: "sup" }), params);
  db.data.set("users/removed", { role: "supervisor", department: "Computer Science", deactivated: true });
  db.data.set("users/incoming", { role: "supervisor", department: "Computer Science", displayName: "Incoming" });
  db.data.set("users/lead", { ...db.data.get("users/lead"), projectId: "p" });
  try {
    process.env.YCT_ROSTER_MANAGER_UIDS = "trusted-hod";
    user = { uid: "public-hod", role: "hod", department: "Computer Science" };
    assert.equal((await route.GET(req({}), params)).status, 404);
    assert.equal((await move("incoming")).status, 409);

    user = { uid: "trusted-hod", role: "hod", department: "Computer Science" };
    const { supervisors } = await (await route.GET(req({}), params)).json();
    assert.deepEqual(supervisors.map(s => s.id), ["incoming"]);
    assert.equal((await move("removed")).status, 400);
    assert.equal((await move("incoming")).status, 200);
    assert.equal(db.data.get("projects/p").supervisorId, "incoming");
    assert.equal(db.data.get("users/lead").supervisorId, "incoming");
    assert.equal(db.data.get("projects/p").reassignmentRequestedBy, null);
    assert.equal((await move("incoming")).status, 200, "duplicate direct transfer has no further effects");
  } finally {
    if (before === undefined) delete process.env.YCT_ROSTER_MANAGER_UIDS;
    else process.env.YCT_ROSTER_MANAGER_UIDS = before;
  }
});

test("a final submission after publication is not Overdue from defence alone once all chapters are approved", async () => {
  db.data.set("department_defence/Computer%20Science", { date: "2099-02-15", time: "09:30" });
  db.data.get("projects/p").chapterStatuses = Array(5).fill("approved");
  const response = await routes.submit.POST(req({ ...upload, kind: "final", chapterNumber: undefined }), params);
  assert.equal(response.status, 200);
  const { submissionId } = await response.json();
  user = supervisor();
  assert.equal((await routes.review.PATCH(req({ status: "approved" }), { params: { projectId: "p", submissionId } })).status, 200);
  const saved = db.data.get("projects/p");
  const { isDefenceEligible } = require("../lib/project-stages.ts");
  assert.equal(saved.status, "approved");
  assert.equal(saved.finalApproved, true);
  assert.equal(saved.milestoneStatus, "on_track");
  assert.equal(isDefenceEligible(saved), true);
});

test("HOD project removal is scoped, atomic and does not delete student profiles or submitted files", async () => {
  const route = require("../app/api/projects/[projectId]/removal/route.ts");
  const before = process.env.YCT_ROSTER_MANAGER_UIDS;
  const original = db.data.get("projects/p");
  const submission = { filePath: "private/demo.pdf" };
  db.data.set("projects/p/submissions/preservation-test", submission);
  for (const uid of ["lead", "partner"]) db.data.set(`users/${uid}`, { ...db.data.get(`users/${uid}`), projectId: "p", supervisorId: "sup" });
  try {
    process.env.YCT_ROSTER_MANAGER_UIDS = "trusted-hod";
    user = { uid: "public-hod", role: "hod", department: "Computer Science" };
    assert.equal((await route.DELETE(req({}), params)).status, 403);
    user = { uid: "trusted-hod", role: "hod", department: "Civil Engineering" };
    assert.equal((await route.DELETE(req({}), params)).status, 404);
    user.department = "Computer Science";
    assert.equal((await route.GET(req({}), params)).status, 200);
    assert.equal((await route.DELETE(req({}), params)).status, 200);
    assert.equal(db.data.has("projects/p"), false);
    assert.deepEqual(db.data.get("removed_projects/p").project, original);
    assert.equal(db.data.get("projects/p/submissions/preservation-test"), submission);
    for (const uid of ["lead", "partner"]) {
      assert.equal(db.data.get(`users/${uid}`).projectId, null);
      assert.notEqual(db.data.get(`users/${uid}`).deactivated, true);
    }
    assert.equal((await route.DELETE(req({}), params)).status, 200);
    assert.equal([...db.data.keys()].filter(key => key.startsWith("department_roster_audit/")).length, 1);
  } finally {
    if (before === undefined) delete process.env.YCT_ROSTER_MANAGER_UIDS;
    else process.env.YCT_ROSTER_MANAGER_UIDS = before;
  }
});

test("students can request account deletion but only the designated HOD can remove access", async () => {
  const route = require("../app/api/account/deletion/route.ts");
  const authTime = Math.floor(Date.now() / 1000);
  const decoded = { uid: "lead", role: "student", department: "Computer Science", auth_time: authTime };
  auth.verifySessionCookie = async () => decoded;
  auth.verifyIdToken = async () => decoded;
  auth.updateUser = async () => assert.fail("student request must not disable account");
  auth.revokeRefreshTokens = async () => assert.fail("student request must not revoke login");
  const close = () => route.POST({ cookies: { get: () => ({ value: "test-session" }) }, json: async () => ({ idToken: "test-token" }) });
  db.data.set("users/lead", { ...db.data.get("users/lead"), projectId: "p" });
  assert.equal((await close()).status, 200);
  assert.equal((await close()).status, 200);
  assert.equal(db.data.get("users/lead").deactivated, undefined);
  assert.equal(db.data.get("users/lead").projectId, "p");
  assert.equal(db.data.has("projects/p"), true);
  assert.equal(db.data.get("account_deletion_requests/lead").status, "pending");
});

test("pending review queues agree across roles and include topic and latest file reviews", async () => {
  const queue = require("../app/api/work-queue/route.ts");
  db.data.set("projects/p", { ...project, topicStatus: "pending" });
  const put = (id, changes) => db.data.set("projects/" + id, { ...project, ...changes });
  put("topic-two", { topicStatus: "pending" });
  put("declined", { topicStatus: "declined" });
  put("archived", { status: "archived", topicStatus: "pending" });
  put("finished", { finalApproved: true, status: "approved", topicStatus: "pending" });
  put("other-supervisor", { supervisorId: "other", topicStatus: "pending" });
  put("other-department", { department: "Electrical Engineering", topicStatus: "pending" });
  const submit = (projectId, id, kind, chapterNumber, version, status) =>
    db.data.set(`projects/${projectId}/submissions/${id}`, { kind, chapterNumber, version, status, fileName: id + ".pdf" });
  submit("p", "stale-proposal", "proposal", null, 1, "pending_review");
  submit("p", "latest-proposal", "proposal", null, 2, "approved");
  submit("p", "old-chapter", "chapter", 1, 1, "pending_review");
  submit("p", "latest-chapter", "revision", 1, 2, "pending_review");
  submit("archived", "not-visible", "proposal", null, 1, "pending_review");

  user = supervisor();
  const own = await (await queue.GET()).json();
  assert.deepEqual(own.pending.map(row => [row.id, row.reviewKind, row.submissionId]), [
    ["p", "topic", undefined], ["p", "submission", "latest-chapter"], ["topic-two", "topic", undefined],
  ]);

  user = { ...user, uid: "hod", role: "hod" };
  const department = await (await queue.GET()).json();
  assert.deepEqual(department.pending.filter(row => row.supervisorId === "sup"), own.pending);
  assert.equal(department.pending.length, 4);
  for (const [filter, status] of [["onTrack", "on_track"], ["behind", "behind"], ["overdue", "stalled"]]) {
    assert.equal(department[filter].length, department.byMilestoneStatus[status]);
  }

  user = student();
  assert.equal((await queue.GET()).status, 403);
});


test("supervisor dashboard queue keeps risks and actionable work separate", () => {
  const { supervisorQueueSection } = require("../lib/supervisor-queue.ts");
  const normal = { status: "active", milestoneStatus: "on_track", openTicketCount: 0 };
  assert.equal(supervisorQueueSection(normal, false), null);
  assert.equal(supervisorQueueSection(normal, true), "tickets");
  assert.equal(supervisorQueueSection({ ...normal, topicStatus: "pending" }, false), "tickets");
  assert.equal(supervisorQueueSection({ ...normal, openTicketCount: 2 }, false), "tickets");
  assert.equal(supervisorQueueSection({ ...normal, milestoneStatus: "stalled", openTicketCount: 2 }, true), "attention");
  assert.equal(supervisorQueueSection({ ...normal, milestoneStatus: "behind" }, true), "attention");
  assert.equal(supervisorQueueSection({ ...normal, lateRegistrationStatus: "pending" }, true), "attention");
  assert.equal(supervisorQueueSection({ ...normal, status: "archived", milestoneStatus: "stalled" }, true), null);
});

test("assigned supervisor can archive and restore a project without changing its records", async () => {
  const file = "projects/p/submissions/s";
  db.data.set(file, { fileName: "kept.pdf" });
  db.data.set("projects/p", { ...db.data.get("projects/p"), status: "submitted", milestoneStatus: "stalled" });
  const change = status => routes.patch.PATCH(req({ status }), params);
  user = student();
  assert.equal((await change("archived")).status, 403);
  user = { ...supervisor(), department: "Other department" };
  assert.equal((await change("archived")).status, 403);
  user = supervisor();
  assert.equal((await routes.patch.PATCH(req({ status: "archived", defenseDate: "2027-01-01" }), params)).status, 400);
  assert.equal((await change("archived")).status, 200);
  assert.equal((await change("archived")).status, 200);
  assert.equal(db.data.get("projects/p").status, "archived");
  assert.equal(db.data.get("projects/p").archivedFromStatus, "submitted");
  assert.equal(db.data.get(file).fileName, "kept.pdf");
  assert.equal((await routes.patch.PATCH(req({ nextDeadline: "2027-01-01" }), params)).status, 409);
  assert.equal((await change("active")).status, 200);
  assert.equal(db.data.get("projects/p").status, "submitted");
  assert.equal(db.data.get("projects/p").archivedFromStatus, null);
  const titles = [...db.data.values()].map(row => row.title);
  assert.equal(titles.filter(title => title === "Project archived").length, 1);
  assert.equal(titles.filter(title => title === "Project restored").length, 1);
});

test("official defence status changes at the scheduled start and the next Lagos midnight", () => {
  const { defenceStatusLabel } = require("../lib/defence-schedule.ts");
  const schedule = { date: "2026-12-08", time: "08:30" };
  const at = (utc) => defenceStatusLabel(schedule, new Date(utc));

  assert.equal(at("2026-12-06T07:30:00Z"), "2 days until defence.");
  assert.equal(at("2026-12-08T07:29:59.999Z"), "Less than 24 hours until defence.");
  assert.equal(at("2026-12-08T07:30:00Z"), "Defence is currently ongoing.");
  assert.equal(at("2026-12-08T22:59:59.999Z"), "Defence is currently ongoing.");
  assert.equal(at("2026-12-08T23:00:00Z"), "Defence completed.");
  assert.equal(at("2026-12-10T07:00:00Z"), "Defence completed.");
  assert.equal(defenceStatusLabel(
    { date: "2026-12-31", time: "23:45" }, new Date("2026-12-31T23:00:00Z"),
  ), "Defence completed.");
});
