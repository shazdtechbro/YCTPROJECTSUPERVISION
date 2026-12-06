const assert = require('node:assert/strict');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { request, chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const projectId = 'demo-yct-release';
const host = 'http://127.0.0.1:3144';
const emulator = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
initializeApp({ projectId });
const auth = getAuth(), db = getFirestore();
const dept = 'Computer Science', password = 'YctVerification!28';
const run = Date.now().toString(36);
const stamp = Date.now().toString().slice(-6);
const output = path.resolve('../yct-release-evidence');
fs.mkdirSync(output, { recursive: true });
const date = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const log = (ticket, name, actual) => console.log(`${ticket} | ${name} | ${actual}`);
const options = { baseURL: host, timeout: 120000 };

async function result(response, status = 200) {
  const body = await response.json().catch(() => ({}));
  assert.equal(response.status(), status, JSON.stringify(body));
  return body;
}
async function account(key, role, provision = false, department = dept, number = null) {
  const uid = `${run}-${key.toLowerCase().replaceAll(" ", "-")}`;
  const matric = number ? `F/HD/24/${stamp}${number}` : null;
  const email = `${uid}@demo.test`;
  await auth.createUser({ uid, email, password, displayName: key });
  if (!provision) {
    await auth.setCustomUserClaims(uid, { role, department });
    await db.doc(`users/${uid}`).set({ uid, role, department, displayName: key, email, createdAt: Timestamp.now(), ...(matric ? { matricNumber: matric } : {}) });
    if (role === 'supervisor') {
      await db.doc(`dashboard_stats/${uid}`).set({ supervisorId: uid, supervisorName: key, department, activeProjects: 0, overdueCount: 0 });
    }
  }
  const context = await request.newContext(options);
  const token = async () => (await result(await context.post(`${emulator}/accounts:signInWithPassword?key=demo-key`, { data: { email, password, returnSecureToken: true } }))).idToken;
  if (provision) await result(await context.post('/api/auth/provision', { data: { idToken: await token(), role, department, displayName: key, matricNumber: matric } }));
  await result(await context.post('/api/session', { data: { idToken: await token() } }));
  return { uid, matric, email, role, token, context };
}
const post = (who, url, data, status) => who.context.post(url, { data }).then(response => result(response, status));
const patch = (who, url, data, status) => who.context.patch(url, { data }).then(response => result(response, status));
const get = (who, url, status) => who.context.get(url).then(response => result(response, status));
const project = id => `/api/projects/${id}`;
const record = id => db.doc(`projects/${id}`);
const data = async id => (await record(id).get()).data();
const notices = async who => (await db.collection(`users/${who.uid}/notifications`).get()).docs.map(s => s.data());
const create = async (who, supervisor, title) => (await post(who, '/api/projects', { title, supervisorId: supervisor.uid })).projectId;
const upload = (id, kind, chapterNumber, fileName = 'sample.pdf') => ({ kind, chapterNumber, storagePath: `projects/${id}/submissions/dummy/${fileName}`, fileName, fileSize: 128 });

async function browserLogin(page, who) {
  await page.goto('/login', { timeout: 120000 });
  if (who.role !== 'student') {
    const label = who.role === 'hod' ? 'Head of Department' : 'Supervisor';
    const trigger = page.locator('#login-role');
    await trigger.waitFor();
    for (let i = 0; i < 8; i++) {
      const option = page.getByRole('option', { name: label, exact: true });
      if (await option.isVisible()) { await option.click(); break; }
      await trigger.click();
      await option.waitFor({ timeout: 2000 }).catch(() => undefined);
    }
  }
  await page.locator('#email').fill(who.role === 'student' ? who.matric : who.email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(`**/${who.role}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 30000 });
}

async function openDashboardCard(page, actor, destination, useTouch) {
  await page.goto(`/${actor}/dashboard`);
  const tile = page.locator(`a[href="${destination}"]`).filter({ has: page.locator(".font-display") });
  await tile.locator(".font-display").filter({ hasText: /^\d+$/ }).waitFor();
  const count = await tile.locator(".font-display").innerText();
  const navigate = page.waitForURL(url => url.pathname + url.search === destination, { waitUntil: "domcontentloaded" });
  await (useTouch ? tile.tap() : tile.click());
  await navigate;
  return Number(count);
}

async function checkCards(page, actor, work, useTouch) {
  const filters = actor === "supervisor" ? ["active", "pending", "overdue"] : ["active", "pending", "overdue"];
  for (const filter of filters) {
    const count = await openDashboardCard(page, actor, `/${actor}/work?filter=${filter}`, useTouch);
    assert.equal(count, work[filter].length, `${actor} ${filter} card count`);
    const rows = page.locator("main ul > li").filter({ has: page.locator(`a[href^="/${actor}/projects/"]`) });
    if (count) await rows.first().waitFor();
    assert.equal(await rows.count(), count);
  }
  if (actor === "hod") {
    const count = await openDashboardCard(page, actor, "/hod/supervisors", useTouch);
    const records = page.locator('main a[href^="/hod/supervisors/"]');
    if (count) await records.first().waitFor();
    assert.equal(await records.count(), count);
  }
  log(actor === "hod" ? "R06" : "R05", useTouch ? "mobile cards" : "desktop cards", "all requested cards opened matching records");
}

(async () => {
  const [sup, other, hod, external] = await Promise.all([
    account('Assigned Supervisor', 'supervisor'), account('Receiving Supervisor', 'supervisor'),
    account('Department HOD', 'hod'), account('External HOD', 'hod', false, 'Electrical Engineering'),
  ].map(async promised => promised));
  if (process.env.YCT_STATS_ONLY === "true") {
    const [first, second, third, outsider] = await Promise.all([
      account("Review Student A", "student", false, dept, 1),
      account("Review Student B", "student", false, dept, 2),
      account("Other Review Student", "student", false, dept, 3),
      account("External Review Student", "student", false, "Electrical Engineering", 4),
    ]);
    const extSupervisor = await account("External Supervisor", "supervisor", false, "Electrical Engineering");
    const [a, b, c, d] = await Promise.all([
      create(first, sup, "Topic Waiting"), create(second, sup, "Upload Waiting"),
      create(third, other, "Other Supervisor Topic"), create(outsider, extSupervisor, "External Topic"),
    ]);
    await patch(sup, project(b), { topicStatus: "approved" });
    const file = await post(second, project(b) + "/submissions", upload(b, "proposal", undefined, "pending-review.pdf"));
    const late = new Date(Date.now() - 2 * 86_400_000);
    await record(b).update({ stageDeadlines: { proposal: late.toISOString().slice(0, 10) } });
    await db.doc(`projects/${b}/submissions/${file.submissionId}/comments/example`).set({ body: "Example comment", authorName: "Test Supervisor", createdAt: Timestamp.now() });
    await db.doc(`projects/${b}/tickets/example`).set({ title: "Example task", status: "open", authorName: "Test Supervisor", createdAt: Timestamp.now() });

    const own = await get(sup, "/api/work-queue");
    const all = await get(hod, "/api/work-queue");
    assert.deepEqual(all.pending.filter(row => row.supervisorId === sup.uid), own.pending);
    assert.deepEqual(own.pending.map(row => row.reviewKind).sort(), ["submission", "topic"]);
    assert.ok(all.pending.some(row => row.id === c));
    assert.ok(!all.pending.some(row => row.id === d));
    assert.equal((await get(hod, "/api/reports/activity")).submissions.length, 1);
    await get(sup, "/api/reports/activity", 403);
    const launch = () => chromium.launch(process.env.YCT_CHROMIUM_PATH ? { executablePath: process.env.YCT_CHROMIUM_PATH, args: ["--no-sandbox", "--no-zygote", "--single-process", "--disable-gpu"] } : { channel: "chrome" });
    let browser = await launch();
    try {
      const page = await browser.newPage({ baseURL: host, viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
      page.setDefaultTimeout(30000);
      await browserLogin(page, sup);
      await checkCards(page, "supervisor", own, false);
      await page.goto("/supervisor/work?filter=pending");
      await page.getByText("Topic pending", { exact: true }).first().waitFor();
      assert.equal(await page.locator('a[href$="#topic-review"]').count(), 1);
      assert.equal(await page.locator(`a[href$="submission=${file.submissionId}"]`).count(), 1);
      await page.locator('a[href$="#topic-review"]').click();
      await page.getByRole("heading", { name: "Project Topic Approval" }).waitFor();

      await browser.close();
      browser = await launch();
      const mobile = await browser.newPage({ baseURL: host, viewport: { width: 390, height: 844 }, reducedMotion: "reduce", isMobile: true, hasTouch: true });
      mobile.setDefaultTimeout(30000);
      await browserLogin(mobile, hod);
      await checkCards(mobile, "hod", all, true);
      for (const filter of ["active", "overdue", "pending"]) {
        const destination = `/hod/work?filter=${filter}&supervisor=${sup.uid}`;
        await mobile.goto(`/hod/supervisors/${sup.uid}`);
        const link = mobile.locator(`a[href="${destination}"]`);
        const value = link.locator(".font-display").filter({ hasText: /^\d+$/ });
        await value.waitFor();
        const count = Number(await value.innerText());
        assert.equal(count, own[filter].length);
        await link.tap();
        await mobile.getByText(new RegExp(`^${count} records? assigned to this supervisor$`)).waitFor();
        assert.equal(await mobile.locator("[data-work-row]").count(), count);
      }
      await mobile.screenshot({ path: path.join(output, "pending-reviews-mobile.png"), fullPage: true });
      await mobile.locator(`a[href$="submission=${file.submissionId}"]`).tap();
      await mobile.getByText("pending-review.pdf", { exact: true }).first().waitFor();
      await mobile.goto("/hod/reports");
      for (const [kind, label] of [["submissions", "submissions"], ["comments", "comments"], ["tasks", "tasks"]]) {
        await mobile.getByRole("button", { name: `View ${label}: 1 in the last 60 days` }).tap();
        assert.equal(await mobile.locator("#report-activity-details li").count(), 1, kind);
      }
      const statuses = [["onTrack", "on_track"], ["behind", "behind"], ["overdue", "stalled"]];
      for (const [filter, status] of statuses) {
        await mobile.goto("/hod/reports");
        const href = `/hod/work?filter=${filter}`;
        const legend = mobile.locator(`a[href="${href}"]`);
        const count = await legend.locator(".font-display").innerText();
        assert.equal(Number(count), all.byMilestoneStatus[status]);
        await legend.tap();
        await mobile.getByText(new RegExp(`^${count} records? across the department$`)).waitFor();
        assert.equal(await mobile.locator("[data-work-row]").count(), Number(count));
      }
    } finally {
      await browser.close();
    }
    log("6–7", "review parity and numeric drill-downs", "desktop Supervisor Workspace, mobile HOD Home, supervisor detail, Reports: count and listed rows match");
    return;
  }
  const schedulePath = `department_defence/${encodeURIComponent(dept)}`;
  if (process.env.YCT_RELEASE_LEGACY_ONLY === "true") {
    const schedule = db.doc(schedulePath);
    await schedule.delete();
    await schedule.create({ date: date(7), time: "09:00" });
    const historical = await account("Historical Student", "student", false, dept, 7);
    const newlyRegistered = await account("Current Student", "student", true, dept, 8);
    const historicProject = await create(historical, other, "Historical Project");
    const currentProject = await create(newlyRegistered, other, "Current Project");
    assert.equal((await data(historicProject)).lateRegistrationStatus, undefined);
    assert.equal((await data(currentProject)).lateRegistrationStatus, "pending");
    await result(await hod.context.put("/api/department/defence", { data: { date: date(8), time: "09:00" } }));
    assert.equal((await schedule.get()).get("firstPublishedAt"), undefined);
    await patch(other, project(currentProject), { topicStatus: "approved" });
    await post(newlyRegistered, project(currentProject) + "/submissions", upload(currentProject, "chapter", 1), 409);
    log("R01", "legacy schedule without publication timestamp", "historical project left unclassified, new registration flagged and uploads gated, reschedule preserved unknown cutoff");
    return;
  }
  await db.doc(schedulePath).delete();
  const early = await account('Early Student', 'student', true, dept, 1);
  const earlyCreated = (await db.doc(`users/${early.uid}`).get()).get('createdAt');
  await result(await hod.context.put('/api/department/defence', { data: { date: date(7), time: '09:00' } }));
  const publication = (await db.doc(schedulePath).get()).get('firstPublishedAt').toMillis();
  assert.ok(earlyCreated.toMillis() <= publication);
  const late = await account('Late Student', 'student', true, dept, 2);
  const rejected = await account('Declined Student', 'student', true, dept, 3);
  const candidate = await account('Defence Student', 'student', true, dept, 4);
  const extra = await account('Fifth Student', 'student', true, dept, 5);
  const fifthId = await create(extra, sup, 'Fifth Project');
  const [earlyId, lateId, rejectedId, candidateId] = await Promise.all([
    create(early, sup, 'Smart City Monitoring'), create(late, sup, 'Late Registration Test'),
    create(rejected, sup, 'Decision Test Project'), create(candidate, sup, 'Eligible Defence Project'),
  ]);
  assert.equal((await data(earlyId)).lateRegistrationStatus, undefined);
  assert.equal((await data(lateId)).lateRegistrationStatus, 'pending');
  assert.equal((await data(lateId)).milestoneStatus, 'stalled');
  await patch(sup, project(lateId), { topicStatus: 'approved' });
  await post(late, project(lateId) + '/submissions', upload(lateId, 'chapter', 1), 409);
  await post(late, '/api/submissions/sign-upload', { projectId: lateId, submissionId: 'blocked', kind: 'chapter', fileName: 'blocked.pdf' }, 403);
  await patch(other, project(lateId), { lateRegistrationDecision: 'approved' }, 403);
  await patch(sup, project(lateId), { lateRegistrationDecision: 'approved' });
  await patch(sup, project(lateId), { lateRegistrationDecision: 'approved' });
  assert.equal((await data(lateId)).milestoneStatus, 'stalled');
  const approval = 'Your late registration has been approved by your supervisor. Please begin submitting your chapters immediately to meet the upcoming departmental defence deadline.';
  assert.equal((await notices(late)).filter(n => n.title === approval).length, 1);
  assert.equal((await notices(other)).filter(n => n.title.includes('Late registration needs approval')).length, 0);
  await patch(sup, project(rejectedId), { lateRegistrationDecision: 'declined', reason: 'Use the next session' });
  const decline = 'Your late project registration was declined by your supervisor because registration occurred after the departmental defence date was set. Please contact your supervisor or the HOD’s office for guidance on the next defence session.';
  assert.equal((await notices(rejected)).filter(n => n.title === decline).length, 1);
  assert.equal((await get(rejected, project(rejectedId) + '/late-registration')).reason, 'Use the next session');
  await get(late, project(rejectedId) + '/late-registration', 404);
  await post(rejected, project(rejectedId) + '/submissions', upload(rejectedId, 'chapter', 1), 409);
  const uncoupled = await account('Late Partner', 'student', true, dept, 6);
  await patch(early, project(earlyId), { partners: { addPartner: uncoupled.matric } });
  assert.equal((await data(earlyId)).lateRegistrationStatus, 'pending');
  await post(uncoupled, project(earlyId) + '/submissions', upload(earlyId, 'chapter', 1), 409);
  await patch(early, project(earlyId), { partners: { removePartner: uncoupled.uid } });
  assert.equal((await data(earlyId)).lateRegistrationStatus, undefined);
  await result(await hod.context.put('/api/department/defence', { data: { date: date(8), time: '09:00' } }));
  assert.equal((await db.doc(schedulePath).get()).get('firstPublishedAt').toMillis(), publication);
  log('R01', 'cutoff, gates, decisions, notifications', 'pre/post registration, reschedule, wrong supervisor, exact messages, reason scope and blocked uploads passed');

  for (const status of ['approved', 'declined', 'pending', 'approved']) {
    await patch(sup, project(earlyId), { topicStatus: status });
    assert.equal((await data(earlyId)).topicStatus, status);
    if (status !== 'approved') await post(early, project(earlyId) + '/submissions', upload(earlyId, 'chapter', 1), 409);
  }
  log('R03', 'topic transitions', 'four persisted transitions; pending and declined direct upload attempts rejected');

  const p = await post(early, project(earlyId) + '/submissions', upload(earlyId, 'proposal', undefined, 'chapter-one-looking.pdf'));
  await patch(sup, project(earlyId) + '/submissions/' + p.submissionId, { status: 'approved' });
  const p2 = await post(early, project(earlyId) + '/submissions', upload(earlyId, 'proposal', undefined, 'proposal-v2.pdf'));
  await patch(sup, project(earlyId) + '/submissions/' + p2.submissionId, { status: 'approved' });
  await patch(sup, project(earlyId), { stageDeadline: { stage: 'chapter1', date: date(-1) } });
  assert.equal((await data(earlyId)).milestoneStatus, 'stalled');
  await patch(sup, project(earlyId), { stageDeadline: { stage: 'chapter1', date: date(2) } });
  const chapter1 = await post(early, project(earlyId) + '/submissions', upload(earlyId, 'chapter', 1, 'chapter-1.pdf'));
  assert.equal((await data(earlyId)).milestoneStatus, 'stalled');
  await patch(sup, project(earlyId) + '/submissions/' + chapter1.submissionId, { status: 'changes_requested' });
  await post(early, project(earlyId) + '/submissions/' + chapter1.submissionId + '/comments', { body: 'Chapter One test comment' });
  await patch(early, project(earlyId), { extensionRequestedUntil: date(3), extensionStage: 'chapter1', extensionReason: 'Delay with printing' });
  await patch(sup, project(earlyId), { extensionStatus: 'approved', extensionStage: 'chapter1' });
  await patch(sup, project(earlyId) + '/submissions/' + chapter1.submissionId, { status: 'approved' });
  await patch(sup, project(earlyId), { stageDeadline: { stage: 'chapter2', date: date(4) } });
  assert.equal((await data(earlyId)).extensionStatus, null);
  assert.equal((await data(earlyId)).stageDeadlines.chapter1, date(3));
  log('R02/R04', 'actionable deadlines and stage-specific extension', 'overdue persisted even with a new upload after announcement; Chapter One extension retained its date without active request');
  await patch(sup, project(fifthId), { topicStatus: 'approved' });
  await patch(sup, project(fifthId), { stageDeadline: { stage: 'proposal', date: date(-1) } });
  assert.equal((await data(fifthId)).milestoneStatus, 'stalled');

  const latePending = await post(late, project(lateId) + '/submissions', upload(lateId, 'chapter', 1, 'pending-review.pdf'));
  const queue = await get(sup, '/api/work-queue');
  assert.equal(queue.active.length, 5);
  assert.deepEqual(queue.pending.filter(row => row.reviewKind === 'submission').map(row => row.submissionId), [latePending.submissionId]);
  assert.ok(queue.pending.some(row => row.reviewKind === 'topic' && row.id === rejectedId));
  assert.deepEqual((await get(hod, '/api/work-queue')).pending.filter(row => row.supervisorId === sup.uid), queue.pending);
  assert.equal((await get(other, '/api/work-queue')).pending.length, 0);
  assert.ok(!(await get(external, '/api/work-queue')).active.some(row => row.id === earlyId));
  const notice = (await db.collection(`users/${sup.uid}/notifications`).get()).docs.find(n => n.get('href')?.includes(latePending.submissionId));
  await notice.ref.update({ read: true });
  assert.equal((await get(sup, '/api/work-queue')).pending.length, queue.pending.length);
  log('R05/R06/R11', 'scoped dashboard records', `active=${queue.active.length}, exact pending=${queue.pending.length}, foreign scope excluded; reading notification left pending work`);

  const reminder = { supervisorId: sup.uid, requestId: 'unattended-project-test', note: 'Please check the latest test submission.' };
  const sent = await post(hod, project(lateId) + '/reminders', reminder);
  const repeat = await post(hod, project(lateId) + '/reminders', reminder);
  assert.equal(repeat.sentAt, sent.sentAt);
  await post(external, project(lateId) + '/reminders', reminder, 404);
  assert.equal((await notices(sup)).filter(n => n.title.includes(reminder.note)).length, 1);
  assert.equal((await notices(late)).filter(n => n.title.includes(reminder.note)).length, 0);
  assert.equal((await db.collection(`projects/${lateId}/submissions/${latePending.submissionId}/comments`).get()).size, 0);
  log('R10', 'HOD private reminder', 'one notification, duplicate suppressed, no submission comment and no student notice');

  await record(candidateId).update({ lateRegistrationStatus: 'approved', topicStatus: 'approved', status: 'approved', finalApproved: true, chapterStatuses: Array(5).fill('approved'), milestoneStatus: 'on_track', defenseDate: date(9) });
  const official = await get(hod, '/api/department/defence');
  for (const role of [sup, early]) assert.deepEqual(await get(role, '/api/department/defence'), official);
  assert.equal((await data(candidateId)).defenseDate, date(9));
  log('R07', 'official defence and existing appointment', 'all three roles returned the same official schedule; individual date preserved');

  const fixture = { earlyId, lateId, rejectedId, candidateId, chapter1: chapter1.submissionId, pendingId: latePending.submissionId,
    users: { early: { role: early.role, matric: early.matric, email: early.email }, late: { role: late.role, matric: late.matric, email: late.email },
      sup: { role: sup.role, email: sup.email }, hod: { role: hod.role, email: hod.email } } };
  fs.writeFileSync(path.join(output, 'fixture.json'), JSON.stringify(fixture));
  try {
    const browser = await chromium.launch(process.env.YCT_CHROMIUM_PATH ? { executablePath: process.env.YCT_CHROMIUM_PATH, args: ['--no-sandbox'] } : { channel: 'chrome' });
    try {
      try {
      const desktop = await browser.newContext({ baseURL: host, viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
      const supervisorPage = await desktop.newPage();
      supervisorPage.setDefaultTimeout(45000);
      await browserLogin(supervisorPage, sup);
      await supervisorPage.getByRole('link', { name: /Pending reviews/ }).click();
      await supervisorPage.waitForURL('**/supervisor/work?filter=pending', { waitUntil: 'domcontentloaded' });
      await supervisorPage.getByRole('heading', { name: 'Pending Reviews', exact: true }).waitFor();
      await supervisorPage.getByRole('link', { name: 'Late Registration Test' }).click();
      await supervisorPage.waitForURL(url => url.searchParams.get('submission') === latePending.submissionId);
      await supervisorPage.getByText('pending-review.pdf', { exact: false }).first().waitFor().catch(async error => {
        console.error(supervisorPage.url(), await supervisorPage.locator('body').innerText());
        await supervisorPage.screenshot({ path: path.join(output, 'supervisor-pending-failure.png') });
        throw error;
      });
      await supervisorPage.screenshot({ path: path.join(output, 'supervisor-pending-desktop.png'), fullPage: true });
      await supervisorPage.goto(`/supervisor/projects/${earlyId}`);
      await supervisorPage.getByText('No deadline extension requested for this stage.', { exact: true }).waitFor();
      assert.equal(await supervisorPage.getByText('Delay with printing', { exact: true }).count(), 0);
      await supervisorPage.screenshot({ path: path.join(output, 'chapter-two-extension.png'), fullPage: true });
      await supervisorPage.reload();
      await supervisorPage.getByText('No deadline extension requested for this stage.', { exact: true }).waitFor();
      await supervisorPage.goto('/supervisor/defence');
      await supervisorPage.getByText('Eligible Defence Project', { exact: true }).waitFor();
      await supervisorPage.getByText('Not yet eligible for defence', { exact: true }).first().waitFor();
      assert.equal(await supervisorPage.getByText('Set a project defence date', { exact: true }).count(), 0);
      await supervisorPage.getByText(/09:00 WAT/).waitFor();
      await supervisorPage.screenshot({ path: path.join(output, 'supervisor-defence.png'), fullPage: true });
      log('R04/R05/R07', 'desktop Chromium UI', 'pending tile opened exact file, Chapter Two empty state persisted after reload, eligible and ineligible rows shown with WAT');
      await checkCards(supervisorPage, 'supervisor', await get(sup, '/api/work-queue'), false);
      await desktop.close();
      } catch (error) { console.error('SUPERVISOR BROWSER CHECK FAILED', error); process.exitCode = 1; }

      const mobile = await browser.newContext({ baseURL: host, viewport: { width: 320, height: 800 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
      const hodPage = await mobile.newPage();
      hodPage.setDefaultTimeout(45000);
      await browserLogin(hodPage, hod);
      await openDashboardCard(hodPage, 'hod', '/hod/work?filter=active', true);
      await hodPage.getByRole('heading', { name: 'Active Projects' }).waitFor();
      await hodPage.goto(`/hod/projects/${earlyId}?tab=feedback`);
      const stage = hodPage.getByLabel('Project stage');
      await stage.selectOption('proposal');
      await hodPage.getByLabel('Submission version').waitFor();
      assert.equal(await hodPage.getByLabel('Submission version').locator('option').count(), 2);
      await stage.selectOption('chapter1');
      await hodPage.getByText(/Version \d+ · chapter-1.pdf/).waitFor();
      await hodPage.getByText('Chapter One test comment').waitFor();
      assert.equal(await hodPage.getByText('No supervisor feedback yet.', { exact: true }).count(), 0);
      assert.equal(await hodPage.getByRole('button', { name: 'Open submission comments' }).count(), 0);
      const width = await stage.evaluate(el => ({ control: el.getBoundingClientRect().width, screen: innerWidth, font: getComputedStyle(el).fontSize }));
      assert.ok(width.control >= 250 && width.control <= width.screen && parseFloat(width.font) >= 16, JSON.stringify(width));
      await hodPage.screenshot({ path: path.join(output, 'hod-comment-mobile.png'), fullPage: true });
      await stage.selectOption('chapter2');
      await hodPage.getByText('No submission for this stage', { exact: true }).waitFor();
      assert.equal(await hodPage.getByText('Chapter One test comment').count(), 0);
      log('R06/R08/R09', '320px mobile Chromium', 'HOD Active tile, one Comment entrance, 2/1/0 versions, and stage-specific comment verified');
      await checkCards(hodPage, 'hod', await get(hod, '/api/work-queue'), true);
      await mobile.close();
      const studentPage = await browser.newPage({ baseURL: host, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      await browserLogin(studentPage, extra);
      await studentPage.goto('/student/settings');
      await studentPage.getByRole('button', { name: 'Delete account', exact: true }).click();
      await studentPage.getByText(/This will sign you out and disable your account/).waitFor();
      await studentPage.getByLabel('Confirm your password').fill(password);
      await studentPage.getByRole('button', { name: 'Request deletion' }).click();
      await studentPage.getByRole('heading', { name: 'Account deletion requested' }).waitFor();
      await studentPage.screenshot({ path: path.join(output, 'student-deletion-confirmation.png') });
      assert.equal((await auth.getUser(extra.uid)).disabled, true);
      log('R12', 'student browser deletion', 'password confirmed, reached acknowledgement page, account disabled');
    } finally { await browser.close(); }
  } catch (error) {
    console.error('BROWSER CHECK FAILED', error);
    process.exitCode = 1;
  }

  await patch(early, project(earlyId), { extensionRequestedUntil: date(5), extensionStage: 'chapter2', extensionReason: 'Chapter Two only' });
  await patch(sup, project(earlyId), { extensionStatus: 'approved', extensionStage: 'chapter2' });
  assert.deepEqual((await data(earlyId)).stageDeadlines, { chapter1: date(3), chapter2: date(5) });
  await patch(sup, project(lateId) + '/submissions/' + latePending.submissionId, { status: 'changes_requested' });
  assert.equal((await get(sup, '/api/work-queue')).pending.filter(row => row.reviewKind === 'submission').length, 0);
  log('R04/R11', 'isolated effects', 'only Chapter Two date moved; completing the review removed the pending item');

  await post(other, project(earlyId) + '/reassignment', {}, 403);
  await post(sup, project(earlyId) + '/reassignment', {});
  assert.equal((await data(earlyId)).supervisorId, sup.uid);
  await post(external, project(earlyId) + '/reassignment', { supervisorId: other.uid, expectedSupervisorId: sup.uid }, 404);
  await post(hod, project(earlyId) + '/reassignment', { supervisorId: other.uid, expectedSupervisorId: sup.uid });
  assert.equal((await data(earlyId)).supervisorId, other.uid);
  assert.ok(!(await get(sup, '/api/work-queue')).active.some(row => row.id === earlyId));
  assert.ok((await get(other, '/api/work-queue')).active.some(row => row.id === earlyId));
  assert.ok((await record(earlyId).collection('submissions').doc(chapter1.submissionId).get()).exists);
  assert.equal((await auth.getUser(early.uid)).disabled, false);
  log('R13', 'roster reassignment', 'HOD transferred one assignment; old/new scoped results updated; submission and account preserved');

  await post(rejected, '/api/account/deletion', { idToken: await late.token() }, 403);
  await post(rejected, '/api/account/deletion', { idToken: await rejected.token() });
  assert.equal((await auth.getUser(rejected.uid)).disabled, true);
  assert.equal((await db.doc(`account_deletion_requests/${rejected.uid}`).get()).get('status'), 'pending');
  await get(rejected, project(rejectedId), 401);
  assert.equal((await record(rejectedId).get()).exists, false);
  assert.ok((await db.doc(`removed_projects/${rejectedId}`).get()).exists);
  log('R12', 'self-service deletion request', 'cross-account token rejected, synthetic student disabled, session revoked, request queued, project archived outside the active roster');
})().catch(err => { console.error(err); process.exitCode = 1; });
