const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

async function audit() {
  const [projectId, department, originalPublication] = process.argv.slice(2);
  if (!projectId || !department) {
    throw new Error("Usage: node scripts/audit-late-registration.cjs <firebase-project> <department> [verified-publication-ISO]");
  }
  const emulated = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (emulated && !projectId.startsWith("demo-")) throw new Error("Use a demo project with the emulator.");
  initializeApp(emulated ? { projectId } : { projectId, credential: applicationDefault() });
  const db = getFirestore();
  const schedule = await db.doc(`department_defence/${encodeURIComponent(department)}`).get();
  const storedPublication = schedule.get("firstPublishedAt")?.toMillis?.();
  const confirmedPublication = originalPublication ? Date.parse(originalPublication) : null;
  if (originalPublication && !Number.isFinite(confirmedPublication)) throw new Error("Use a verified ISO publication date and time.");
  const cutoff = storedPublication ?? confirmedPublication;
  if (!cutoff) {
    console.log(JSON.stringify({
      projectId, department, result: "blocked", reason: "Original publication requires evidence. Document creation and defence dates alone do not establish the original event.", writes: 0,
    }));
    return;
  }

  const projects = await db.collection("projects").where("department", "==", department).get();
  const rows = [];
  for (const project of projects.docs) {
    const record = project.data();
    if (record.lateRegistrationStatus) continue;
    if (!record.studentId) {
      rows.push({ project: project.id, finding: "missing-student" });
      continue;
    }
    const ids = Array.from(new Set([record.studentId, ...(record.memberIds ?? [])]));
    const students = await db.getAll(...ids.map(id => db.doc(`users/${id}`)));
    const registrations = students.map(student => student.get("createdAt")?.toMillis?.());
    if (registrations.some(time => time > cutoff)) {
      rows.push({
        project: project.id, finding: "unflagged-late-registration",
        completed: record.finalApproved === true || ["approved", "archived"].includes(record.status),
        nextAction: "Confirm the defence cycle and any recorded decision before applying a flag.",
      });
    } else if (registrations.some(time => !Number.isFinite(time))) {
      rows.push({ project: project.id, finding: "missing-registration-timestamp" });
    }
  }
  console.log(JSON.stringify({
    projectId, department, cutoff: new Date(cutoff).toISOString(),
    source: storedPublication ? "saved publication event" : "supplied verified publication event",
    scanned: projects.size, writes: 0, rows,
  }, null, 2));
}

audit().catch(error => {
  console.error(`Audit failed without writing records: ${error.code ?? error.message}`);
  process.exitCode = 1;
});
