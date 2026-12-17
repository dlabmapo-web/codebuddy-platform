import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { routes } from '../../packages/web/src/lib/routes';
import { enter, fixture, provider, visibleCode } from '../support/classroom-live';

const studio = 'http://127.0.0.1:3309';
const classroomSize = 6;
const rpc = 'http://127.0.0.1:4319/api/rpc';

async function openAccount(browser: Browser, role: string, name: string, parent?: string, initialTokenSeconds?: number, secondTokenSeconds?: number) {
  const context = await browser.newContext({ baseURL: studio, viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const profile = await fixture(page.request, role, parent, name, initialTokenSeconds, secondTokenSeconds);
  await enter(page, profile);
  const response = await page.request.get(provider + '/fixtures/' + profile.id);
  expect(response.ok()).toBe(true);
  const membership = (await response.json()).memberships[0].id as string;
  return { page, profile, membership };
}

// Chromium can retain an established WebSocket when HTTP is set offline.
// Only the explicit outage steps use this hook. Expiry runs against the real gateway.
async function enableNetworkCuts(page: Page) {
  await page.addInitScript(() => {
    const transports = new Set<WebSocket>();
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = class extends NativeWebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (!String(url).includes('/socket.io')) return;
        transports.add(this);
        this.addEventListener('close', () => transports.delete(this));
      }
    };
    window.addEventListener('qa-cut-network', () => {
      for (const socket of transports) socket.close(4000, 'Simulated network outage');
    });
  });
}

async function cutNetwork(page: Page, events: ReturnType<typeof observe>) {
  const before = events.closedTransports;
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('qa-cut-network')));
  await expect.poll(() => events.closedTransports).toBeGreaterThan(before);
}

async function browserSession(page: Page) {
  const parts = (await page.context().cookies()).filter(c => /auth-token(?:\.\d+)?$/.test(c.name)).sort((a,b) => a.name.localeCompare(b.name));
  return JSON.parse(Buffer.from(parts.map(c => c.value).join('').replace(/^base64-/, ''), 'base64url').toString()) as
    { access_token: string; expires_at: number };
}

// Observe the protocol without holding, closing or rewriting the connections.
function observe(page: Page) {
  type Channel = { expires: number; renewals: number };
  type Source = { selected: boolean; sourceRevision: number; materialId: string | null; classId: string | null };
  const active = new Set<Channel>();
  const endedReasons: string[] = [];
  const rejected: Record<string, number> = {};
  const events = { active, endedReasons, rejected, rateLimited: 0, documents: 0, joins: 0, leaves: 0, watchStarts: 0, documentSyncs: 0, closedTransports: 0,
    source: undefined as Source | undefined, hiddenHeartbeats: 0 };
  page.on('request', req => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) events.documents++;
  });
  page.on('websocket', socket => {
    if (!socket.url().includes('/socket.io')) return;
    const channel: Channel = { expires: 0, renewals: 0 };
    const pending = new Map<string, number>();
    const watchRequests = new Set<string>();
    const commands = new Map<string, string>();
    let visit: string | undefined;
    const updates = new Set<string>();
    const expiry = (token: string): number => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).exp;
    const leave = () => { if (active.delete(channel)) events.leaves++; };
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      if (payload.includes('["presence.publish"') && payload.includes('"visibility":"HIDDEN"') &&
          payload.includes('"reason":"heartbeat"')) events.hiddenHeartbeats++;
      if (payload.startsWith('40/monitoring,')) {
        channel.expires = expiry(JSON.parse(payload.slice(payload.indexOf(',') + 1)).token);
      }
      const update = /\/monitoring,(\d+)\["document\.update"/.exec(payload);
      if (update) updates.add(update[1]!);
      const command = /\/monitoring,(\d+)\["([^"]+)"/.exec(payload);
      if (command) commands.set(command[1]!, command[2]!);
      const renewal = /^42\/monitoring,(\d+)(\["session\.renew",.*)$/.exec(payload);
      if (renewal) pending.set(renewal[1]!, expiry(JSON.parse(renewal[2]!)[1].token));
      const watch = /^42\/monitoring,(\d+)\["student\.watch\.start"/.exec(payload);
      if (watch) watchRequests.add(watch[1]!);
      if (payload.includes('["student.watch.start"') || payload.includes('["observation.start"')) events.watchStarts++;
      if (payload.startsWith('41/monitoring')) leave();
    });
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return;
      if (payload.startsWith('42/monitoring,["student.source.changed",')) {
        const [, source] = JSON.parse(payload.slice(payload.indexOf('[')));
        events.source = source;
      }
      if (payload.startsWith('40/monitoring,')) { events.joins++; active.add(channel); }
      if (payload.startsWith('41/monitoring')) leave();
      const updateReply = /^(?:43|46\d+-)\/monitoring,(\d+)\[/.exec(payload);
      if (updateReply) {
        const command = commands.get(updateReply[1]!);
        commands.delete(updateReply[1]!);
        if (command && payload.includes('"ok":false')) {
          const [ack] = JSON.parse(payload.slice(payload.indexOf('[')));
          const reason = command + ' ' + ack.code;
          rejected[reason] = (rejected[reason] ?? 0) + 1;
        }
      }
      if (updateReply && watchRequests.delete(updateReply[1]!)) {
        const [ack] = JSON.parse(payload.slice(payload.indexOf('[')));
        if (ack?.ok) visit = ack.data.visitId;
      }
      if (visit && payload.startsWith('42/monitoring,["watch.ended",')) {
        const [, ended] = JSON.parse(payload.slice(payload.indexOf('[')));
        if (ended.visitId === visit) events.endedReasons.push(ended.reason);
      }
      if (updateReply && updates.delete(updateReply[1]!) && payload.includes('"code":"RATE_LIMITED"')) events.rateLimited++;
      const reply = /^43\/monitoring,(\d+)\[true\]$/.exec(payload);
      const accepted = reply && pending.get(reply[1]!);
      if (reply && accepted) {
        pending.delete(reply[1]!);
        channel.expires = accepted;
        channel.renewals++;
      }
      if (payload.includes('/monitoring,["document.synced"')) events.documentSyncs++;
    });
    socket.on('close', () => {
      if (channel.expires) events.closedTransports++;
      leave();
    });
  });
  return events;
}

async function typeCode(page: Page, value: string) {
  await page.locator('.monaco-editor').first().click();
  // Playwright may be running a Windows-emulated Chrome on a Mac. Select using
  // Monaco's command so the OS modifier cannot turn this into an append.
  await page.evaluate(() => {
    type Editor = { hasTextFocus(): boolean; trigger(source: string, command: string, args: object): void };
    const { monaco } = window as unknown as { monaco: { editor: { getEditors(): Editor[] } } };
    monaco.editor.getEditors().find(editor => editor.hasTextFocus())!.trigger('keyboard', 'editor.action.selectAll', {});
  });
  await page.keyboard.insertText(value);
  await expect.poll(() => visibleCode(page), { timeout: 5_000 }).toBe(value);
}

async function run(page: Page, output: string) {
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByTestId('terminal')).toContainText(output);
}

async function expectMirror(page: Page, value: number) {
  await expect.poll(() => visibleCode(page)).toBe('print(' + value + ')');
  const lines = page.getByTestId('mirrored-terminal').filter({ visible: true }).first().locator('span');
  await expect.poll(async () => (await lines.allTextContents()).map(line => line.trim()).filter(line => /^\d+$/.test(line)))
    .toEqual([String(value)]);
}

async function expectStoredClassDrafts(memberships: string[], materialId: string, programs: string[]) {
  const url = new URL(process.env.COVE_INTEGRATION_DATABASE_URL!);
  if (url.hostname !== '127.0.0.1' || url.pathname !== '/cove_dlab_test') throw new Error('Disposable classroom database required');
  const { Client } = createRequire(resolve('packages/api/package.json'))('pg');
  const db = new Client({ connectionString: url.href });
  await db.connect();
  try {
    await expect.poll(async () => {
      const { rows }: { rows: { code: string }[] } = await db.query(
        `SELECT d.code FROM academy_memberships m JOIN exercise_drafts d ON d.user_id = m.user_id
         WHERE m.id = ANY($1::uuid[]) AND d.material_id = $2::uuid ORDER BY array_position($1::uuid[], m.id)`,
        [memberships, materialId],
      );
      return rows.map(row => row.code);
    }, { message: `All ${programs.length} durable student drafts`, intervals: [1_000, 3_000] }).toEqual(programs);
  } finally {
    await db.end();
  }
}

test('six live students keep the same monitoring connections through idle and active token renewals', async ({ browser }, info) => {
  const realIdle = process.env.COVE_E2E_REAL_IDLE === '1';
  const minute = 60_000;
  test.setTimeout((realIdle ? 45 : 10) * minute);
  const owner = await openAccount(browser, 'lab_head', 'Class manager');
  const parent = owner.profile.id;
  const tutor = await openAccount(browser, 'tutor', 'Assigned teacher', parent, 200, 300);
  const teacher = tutor.page;
  const teacherEvents = observe(teacher);
  const students: Awaited<ReturnType<typeof openAccount>>[] = [];
  for (let i = 0; i < classroomSize; i++) {
    students.push(await openAccount(browser, 'student', 'Student ' + (i + 1), parent, i < 2 ? 185 : undefined, i === 0 ? 300 : undefined));
  }
  const first = students[0]!;
  const studentEvents = observe(first.page);
  await Promise.all([enableNetworkCuts(teacher), enableNetworkCuts(first.page)]);
  // This second learner behaves like a pre-renewal browser. The old token
  // must still expire on the server, then automatic reconnect must recover.
  const legacy = students[1]!.page;
  const legacyEvents = observe(legacy);
  await legacy.addInitScript(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (packet) {
      if (typeof packet === 'string' && packet.includes('["session.renew"')) return;
      send.call(this, packet);
    };
  });
  const scope = owner.profile.academy;
  const setup = await owner.page.request.post(provider + '/fixtures/' + parent + '/classroom', {
    data: { studentFixtureId: first.profile.id, teacherFixtureId: tutor.profile.id },
  });
  expect(setup.ok(), await setup.text()).toBe(true);
  const { classes, materialId } = await setup.json();
  const classId = classes[0].id as string;
  const enrolled = await owner.page.request.post(rpc + '/academyClasses/addStudents', {
    headers: { Authorization: 'Bearer ' + (await browserSession(owner.page)).access_token },
    data: { json: { academyId: scope.id, classId, membershipIds: students.slice(1).map(s => s.membership) } },
  });
  expect(enrolled.ok(), await enrolled.text()).toBe(true);
  await owner.page.context().close();
  for (const { page } of students) {
    await page.goto(routes.academyLearnExercise(scope.slug, materialId, { classId }));
    await expect.poll(() => visibleCode(page)).toBeTruthy();
  }
  await teacher.goto(routes.academyClassroom(scope.slug, classId));
  await Promise.all(students.map(({ page }, i) => typeCode(page, 'print(' + (54001 + i) + ')')));
  await expect(teacher.getByTestId('classroom-live-counts')).toHaveText('6 online · 0 offline · 6 solving');
  console.log('Six students are online and solving the same exercise');
  const select = async (id: string) => {
    await teacher.getByRole('button', { name: /^Switch student,/ }).click();
    const href = routes.academyTeachStudentLive(scope.slug, classId, id);
    await teacher.getByRole('dialog').locator('a[href="' + href + '"]').first().click();
    await expect(teacher).toHaveURL(studio + href);
  };
  await select(first.membership);
  await Promise.all(students.map(({ page }, i) => run(page, String(54001 + i))));
  const visitAll = async () => {
    for (let i = 1; i < classroomSize; i++) {
      await select(students[i]!.membership);
      await expectMirror(teacher, 54001 + i);
    }
    await select(first.membership);
  };
  await expectMirror(teacher, 54001);
  await visitAll();
  await expectMirror(teacher, 54001);
  console.log('Teacher verified six distinct editors and run outputs');

  const studentDocs = studentEvents.documents;
  const teacherDocs = teacherEvents.documents;
  await expect.poll(() => [teacherEvents.active.size, studentEvents.active.size, legacyEvents.active.size]).toEqual([3, 1, 1]);
  const continuity = (events: typeof teacherEvents) => ({
    joins: events.joins, leaves: events.leaves, watchStarts: events.watchStarts, documents: events.documents,
  });
  const staffBefore = continuity(teacherEvents);
  const studentBefore = continuity(studentEvents);
  await expect(teacher.getByTestId('observation-connection')).toHaveText('Live');
  // Sample the visible status throughout both rotations, including DOM
  // replacement. Reading it only after expiry could miss a brief interruption.
  const measureStatus = await teacher.evaluateHandle(() => {
    let interruptions = 0;
    let live = true;
    const observe = new MutationObserver(() => {
      const next = document.querySelector('[data-testid="observation-connection"]')?.textContent?.trim() === 'Live';
      if (live && !next) interruptions++;
      live = next;
    });
    observe.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => { observe.disconnect(); return interruptions; };
  });
  const idleStarted = Date.now();
  const legacyBefore = legacyEvents.joins;
  const channels = [...teacherEvents.active, ...studentEvents.active];
  const firstExpiry = Math.max(...channels.map(channel => channel.expires));
  expect(channels.every(channel => channel.renewals === 0)).toBe(true);
  // Neither participant acts while all four existing channels renew and every
  // original token expires. A replacement connection cannot satisfy these checks.
  await expect.poll(() => channels.every(channel => channel.renewals >= 1), { timeout: 240_000 }).toBe(true);
  await expect.poll(() => Date.now(), { timeout: 120_000 }).toBeGreaterThan((firstExpiry + 1) * 1000);
  expect(continuity(teacherEvents)).toEqual(staffBefore);
  expect(continuity(studentEvents)).toEqual(studentBefore);
  await expect(teacher.getByTestId('observation-connection')).toHaveText('Live');
  await expectMirror(teacher, 54001);
  await expect.poll(() => legacyEvents.joins).toBeGreaterThan(legacyBefore);
  console.log('Idle renewal: all four original channels stayed connected for %d idle seconds through expiry. The older client automatically rejoined.', Math.floor((Date.now() - idleStarted) / 1000));

  // Continue solving together while the next real renewal happens. The
  // teacher writes the variable and the student completes and runs the program.
  const secondExpiry = Math.max(...channels.map(channel => channel.expires));
  expect(channels.every(channel => channel.renewals === 1)).toBe(true);
  let rounds = 0;
  do {
    const value = 64001 + rounds++;
    const assignment = 'value = ' + value;
    await typeCode(teacher, assignment);
    await expect.poll(() => visibleCode(first.page)).toBe(assignment);
    const program = assignment + '\nprint(value + 1)';
    await typeCode(first.page, program);
    await run(first.page, String(value + 1));
    await expect.poll(() => visibleCode(teacher)).toBe(program);
    await expect(teacher.getByTestId('mirrored-terminal')).toContainText(String(value + 1));
    if (channels.every(channel => channel.renewals >= 2) && Date.now() > secondExpiry * 1000) break;
    await first.page.waitForTimeout(5_000);
  } while (Date.now() < (secondExpiry + 15) * 1000);
  expect(channels.every(channel => channel.renewals >= 2)).toBe(true);
  expect(continuity(teacherEvents)).toEqual(staffBefore);
  expect(continuity(studentEvents)).toEqual(studentBefore);
  expect(await measureStatus.evaluate(finish => finish())).toBe(0);
  await measureStatus.dispose();
  console.log('Rate-limited document updates during the journey: student %d, teacher %d.', studentEvents.rateLimited, teacherEvents.rateLimited);
  console.log('Active renewal: %d collaborative edits and Python runs, zero monitoring disconnects or watch restarts.', rounds);
  info.annotations.push({ type: 'renewal continuity', description: '4 original channels, two renewals per channel, ' + rounds + ' collaborative runs' });
  await typeCode(first.page, 'print(74001)');
  await run(first.page, '74001');
  await visitAll();
  await expectMirror(teacher, 74001);
  expect(studentEvents.documents).toBe(studentDocs);
  expect(teacherEvents.documents).toBe(teacherDocs);

  // Keep the gap open past the 30-second presence grace. Clearing it is the
  // only recovery signal; the completed run and document must catch up idle.
  for (const [i, page] of [first.page, teacher].entries()) {
    await cutNetwork(page, i === 0 ? studentEvents : teacherEvents);
    try {
      const value = 84001 + i;
      await typeCode(first.page, 'print(' + value + ')');
      await run(first.page, String(value));
      await page.waitForTimeout(32_000);
    } finally {
      await page.context().setOffline(false);
    }
    await expectMirror(teacher, 84001 + i);
    const token = (await browserSession(first.page)).access_token;
    await expect.poll(async () => {
      const response = await first.page.request.post(rpc + '/learn/getExerciseWorkspace', {
        headers: { Authorization: 'Bearer ' + token },
        data: { json: { academyId: scope.id, classId, materialId } },
      });
      expect(response.ok()).toBe(true);
      return (await response.json()).json.draft?.code;
    }).toBe('print(' + (84001 + i) + ')');
    console.log((i === 0 ? 'Student' : 'Teacher') + ' network returned after 32 seconds; editor, output and saved draft matched');
  }
  await typeCode(first.page, 'print(int(input()) + 1)');
  await first.page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(teacher.getByTestId('mirrored-waiting')).toBeVisible();
  const beforeInput = studentEvents.documentSyncs;
  await cutNetwork(first.page, studentEvents);
  await first.page.context().setOffline(false);
  await expect.poll(() => studentEvents.documentSyncs).toBeGreaterThan(beforeInput);
  await expect(teacher.getByTestId('mirrored-waiting')).toBeVisible();
  const input = first.page.getByRole('textbox', { name: /program input/i });
  await input.fill('95000');
  await input.press('Enter');
  await expect(teacher.getByTestId('mirrored-terminal').locator('span').filter({ hasText: /^95001\s*$/ })).toHaveCount(1);
  const fixtureResponse = await first.page.request.get(provider + '/fixtures/' + first.profile.id);
  expect(fixtureResponse.ok()).toBe(true);
  expect((await fixtureResponse.json()).studentLeaseCount).toBe(0);
  const idleSince = Date.now();
  const beforeIdleTeacher = continuity(teacherEvents);
  const beforeIdleStudent = continuity(studentEvents);
  for (const minutes of [16, 31]) {
    if (realIdle) {
      await first.page.waitForTimeout(Math.max(0, idleSince + minutes * minute - Date.now()));
    } else {
      // A clock jump also skips the transport's heartbeat deadline. Only the
      // wall-clock run can assert continuity of individual WebSocket connections.
      await Promise.all([teacher, first.page].map(page => page.clock.setFixedTime(idleSince + minutes * minute)));
      await first.page.waitForTimeout(1_200);
    }
    console.log('Idle sign-out check at %d %s minutes.', minutes, realIdle ? 'elapsed' : 'simulated');
    await expect(first.page.getByRole('button', { name: 'Continue session' })).toHaveCount(0);
    await expect(teacher.getByTestId('observation-connection')).toHaveText('Live');
  }
  await typeCode(first.page, 'print(96001)');
  await expect.poll(() => visibleCode(teacher)).toBe('print(96001)');
  const lines = await first.page.locator('.monaco-editor .view-lines').first().boundingBox();
  expect(lines).not.toBeNull();
  const pointer = teacher.locator('[data-testid="peer-pointer"][data-peer-surface="editor"]').first();
  let movement = 0;
  await expect.poll(async () => {
    await first.page.mouse.move(lines!.x + 45 + (++movement % 2), lines!.y + Math.min(12, lines!.height / 3));
    return pointer.isVisible();
  }, { intervals: [150], timeout: 15_000 }).toBe(true);
  await run(first.page, '96001');
  await expectMirror(teacher, 96001);
  const token = (await browserSession(first.page)).access_token;
  await expect.poll(async () => {
    const saved = await first.page.request.post(rpc + '/learn/getExerciseWorkspace', {
      headers: { Authorization: 'Bearer ' + token },
      data: { json: { academyId: scope.id, classId, materialId } },
    });
    expect(saved.ok()).toBe(true);
    return (await saved.json()).json.draft?.code;
  }).toBe('print(96001)');
  if (realIdle) {
    expect(continuity(teacherEvents)).toEqual(beforeIdleTeacher);
    expect(continuity(studentEvents)).toEqual(beforeIdleStudent);
  }
  console.log('After the idle pause the teacher saw the new code, mouse pointer and Python output.');
  expect(studentEvents.documents).toBe(studentDocs);
  expect(teacherEvents.documents).toBe(teacherDocs);

  if (realIdle) {
    await Promise.all(students.map(async ({ page }, i) => {
      await typeCode(page, 'print(' + (97001 + i) + ')');
      await run(page, String(97001 + i));
    }));
    for (const [i, returning] of students.entries()) {
      if (i > 0) await select(returning.membership);
      await expectMirror(teacher, 97001 + i);
    }
    console.log('All six returning students edited and ran code. The teacher saw all six results.');
  }
});

async function openLargeClass(browser: Browser, tokenSeconds?: number, size = 18, includeSecondProgramming = false) {
  const owner = await openAccount(browser, 'lab_head', 'Class manager');
  const parent = owner.profile.id;
  const tutor = await openAccount(browser, 'tutor', 'Assigned teacher', parent, tokenSeconds);
  // Count sockets opened by the problem and watch pages. Login can finish
  // opening its own dashboard socket after the redirect has completed.
  const teacher = await tutor.page.context().newPage();
  await tutor.page.close();
  const teacherEvents = observe(teacher);
  const students: Array<Awaited<ReturnType<typeof openAccount>> & { events: ReturnType<typeof observe> }> = [];
  for (let i = 0; i < size; i++) {
    const student = await openAccount(browser, 'student', 'Learner ' + (i + 1), parent, tokenSeconds);
    const page = await student.page.context().newPage();
    await student.page.close();
    students.push({ ...student, page, events: observe(page) });
  }
  const first = students[0]!;
  const setup = await owner.page.request.post(provider + '/fixtures/' + parent + '/classroom', {
    data: { studentFixtureId: first.profile.id, teacherFixtureId: tutor.profile.id, includeSecondProgramming },
  });
  expect(setup.ok(), await setup.text()).toBe(true);
  const { classes, materialId, secondProgrammingMaterialId } = await setup.json();
  const classId = classes[0].id as string;
  const scope = owner.profile.academy;
  if (students.length > 1) {
    const enrolled = await owner.page.request.post(rpc + '/academyClasses/addStudents', {
      headers: { Authorization: 'Bearer ' + (await browserSession(owner.page)).access_token },
      data: { json: { academyId: scope.id, classId, membershipIds: students.slice(1).map(s => s.membership) } },
    });
    expect(enrolled.ok(), await enrolled.text()).toBe(true);
  }
  await owner.page.context().close();
  // Stagger the initial editor downloads on the local machine. All editors
  // stay open, and each editing and execution round starts across the class at once.
  for (let i = 0; i < size; i += 3) {
    await Promise.all(students.slice(i, i + 3).map(async ({ page }) => {
      await page.goto(routes.academyLearnExercise(scope.slug, materialId, { classId }));
      await expect.poll(() => visibleCode(page)).toBeTruthy();
    }));
  }
  await teacher.goto(routes.academyClassroom(scope.slug, classId));
  const roster = teacher.getByTestId('classroom-live-counts');
  const counts = `${size} online · 0 offline · ${size} solving`;
  await expect(roster).toHaveText(counts);
  console.log(new Date().toISOString(), 'All signed-in student editors are open and the roster shows ' + counts);

  return { scope, classId, materialId, secondProgrammingMaterialId, students, teacher, teacherEvents, counts, roster };
}

// Playwright emulates focus in *each* Chromium page. Drive only the browser
// lifecycle signals here. Login, input, presence, sockets and Python stay real.
async function studentTabVisibility(page: Page, foreground: boolean) {
  if (foreground) await page.bringToFront();
  const state = await page.evaluate(visible => {
    Object.defineProperties(document, {
      hidden: { configurable: true, get: () => !visible },
      visibilityState: { configurable: true, get: () => visible ? 'visible' : 'hidden' },
      hasFocus: { configurable: true, value: () => visible },
    });
    if (!visible) window.dispatchEvent(new Event('blur'));
    document.dispatchEvent(new Event('visibilitychange'));
    if (visible) window.dispatchEvent(new Event('focus'));
    return [document.hidden, document.visibilityState, document.hasFocus()];
  }, foreground);
  expect(state).toEqual([!foreground, foreground ? 'visible' : 'hidden', foreground]);
}

for (const size of [1, 20]) {
  test(`student tabs with ${size} learner${size === 1 ? '' : 's'}: live code and Python output follow the active tab`, async ({ browser }, info) => {
    test.setTimeout((size === 1 ? 5 : 15) * 60_000);
    const { scope, classId, materialId, secondProgrammingMaterialId, students, teacher, teacherEvents, roster, counts } =
      await openLargeClass(browser, undefined, size, true);
    const first = students[0]!;
    const monitor = teacher.getByTestId('programming-monitor');
    const backToLive = teacher.getByRole('button', { name: 'Return to live', exact: true });
    const log = (message: string) => console.log(new Date().toISOString(), `[${size}]`, message);
    const capture = async (name: string) => {
      await expect(roster).toHaveText(counts);
      const path = resolve('outputs/student-multi-tab', `${size}-${name}.png`);
      await teacher.screenshot({ path, animations: 'disabled' });
      await info.attach(name, { path, contentType: 'image/png' });
    };
    const select = async (membership: string) => {
      await teacher.getByRole('button', { name: /^Switch student,/ }).click();
      const href = routes.academyTeachStudentLive(scope.slug, classId, membership);
      await teacher.getByRole('dialog').locator(`a[href="${href}"]`).first().click();
      await expect(teacher).toHaveURL(studio + href);
    };
    const expectLive = async (id: string) => {
      await expect(monitor).toHaveAttribute('data-displayed-material', id);
      await expect(monitor).toHaveAttribute('data-pointer-source-material', id);
      await expect(monitor).toHaveAttribute('data-display-mode', 'live');
      await expect(teacher.getByTestId('observation-connection')).toHaveText('Live');
      await expect(backToLive).toHaveCount(0);
    };
    const selected = async (events: ReturnType<typeof observe>, id: string) => {
      await expect.poll(() => events.source, { timeout: 20_000 })
        .toMatchObject({ selected: true, materialId: id, classId });
      log(`Selected ${id} at source revision ${events.source!.sourceRevision}`);
    };
    const secondTab = async (id: string) => {
      // Share the original browser session. A second sign-in would test
      // two independent sessions instead of a duplicated student tab.
      const page = await first.page.context().newPage();
      const events = observe(page);
      await page.goto(routes.academyLearnExercise(scope.slug, id, { classId }));
      await expect.poll(() => visibleCode(page)).toBeTruthy();
      await studentTabVisibility(page, true);
      await selected(events, id);
      return { page, events };
    };
    const publishRun = async (page: Page, value: number) => {
      await typeCode(page, `print(${value})`);
      await run(page, String(value));
      await expectMirror(teacher, value);
      log(`Teacher received live code and output ${value}`);
    };
    try {
      const base = 61001;
      await select(first.membership);
      await expectLive(materialId);
      await studentTabVisibility(first.page, true);
      await selected(first.events, materialId);
      await publishRun(first.page, base);
      const dashboard = await first.page.context().newPage();
      const dashboardEvents = observe(dashboard);
      await dashboard.addInitScript(() => {
        Object.defineProperties(document, {
          hidden: { configurable: true, get: () => true },
          visibilityState: { configurable: true, get: () => 'hidden' },
          hasFocus: { configurable: true, value: () => false },
        });
      });
      await dashboard.goto(routes.academy(scope.slug));
      await expect.poll(() => dashboardEvents.source?.selected).toBe(false);
      await expectLive(materialId);
      await studentTabVisibility(first.page, false);
      const other = await secondTab(secondProgrammingMaterialId);
      // The two exercises deliberately have identical titles. The teacher
      // keeps their current lesson until choosing to follow the new one.
      await expect(backToLive).toBeVisible();
      await expect(monitor).toHaveAttribute('data-displayed-material', materialId);
      await backToLive.click();
      await expectLive(secondProgrammingMaterialId);
      await publishRun(other.page, 62002);
      const beforeHeartbeat = first.events.hiddenHeartbeats;
      const beforeDashboard = dashboardEvents.hiddenHeartbeats;
      const activeRevision = other.events.source!.sourceRevision;
      const starts = teacherEvents.watchStarts;
      const started = Date.now();
      await expect.poll(() => Math.min(
        first.events.hiddenHeartbeats - beforeHeartbeat,
        dashboardEvents.hiddenHeartbeats - beforeDashboard,
      ), { timeout: 75_000, intervals: [500, 1_000] }).toBeGreaterThanOrEqual(2);
      log(`Two heartbeats from each background tab in ${Date.now() - started} ms`);
      await selected(other.events, secondProgrammingMaterialId);
      expect(other.events.source!.sourceRevision).toBe(activeRevision);
      expect(teacherEvents.watchStarts).toBe(starts);
      expect(first.events.source?.selected).toBe(false);
      expect(dashboardEvents.source?.selected).toBe(false);
      await dashboard.close();
      await expectLive(secondProgrammingMaterialId);
      await expectMirror(teacher, 62002);
      await capture('second-exercise');
      await typeCode(teacher, 'print(62003)');
      await expect.poll(() => visibleCode(other.page)).toBe('print(62003)');
      expect(await visibleCode(first.page)).toBe(`print(${base})`);
      await run(other.page, '62003');
      await expectMirror(teacher, 62003);
      await expectStoredClassDrafts([first.membership], secondProgrammingMaterialId, ['print(62003)']);
      const switched = Date.now();
      await studentTabVisibility(other.page, false);
      await studentTabVisibility(first.page, true);
      await selected(first.events, materialId);
      log(`Focus alone selected the first tab in ${Date.now() - switched} ms`);
      await backToLive.click();
      await expectLive(materialId);
      await publishRun(first.page, 63001);
      await capture('back-to-first-exercise');
      await other.page.close();
      await expectStoredClassDrafts([first.membership], materialId, ['print(63001)']);

      // Reopen this exact draft in another tab. No lesson change or manual
      // teacher navigation should be needed to receive the new terminal.
      await studentTabVisibility(first.page, false);
      const duplicate = await secondTab(materialId);
      await expect.poll(() => visibleCode(duplicate.page)).toBe('print(63001)');
      await expectLive(materialId);
      await expect(teacher.getByTestId('mirrored-terminal').filter({ visible: true }).getByText('63001', { exact: true })).toHaveCount(0);
      await publishRun(duplicate.page, 64001);
      await capture('duplicate-draft');
      const previousRevision = duplicate.events.source!.sourceRevision;
      await studentTabVisibility(duplicate.page, false);
      await studentTabVisibility(first.page, true);
      await selected(first.events, materialId);
      expect(first.events.source!.sourceRevision).toBeGreaterThan(previousRevision);
      await expectLive(materialId);
      await expect.poll(() => visibleCode(first.page)).toBe('print(64001)');
      await expect(teacher.getByTestId('mirrored-terminal').filter({ visible: true }).first()).toContainText('63001');
      await typeCode(teacher, 'print(64002)');
      await expect.poll(() => visibleCode(first.page)).toBe('print(64002)');
      // Keep every student and the duplicate tab open while the class runs.
      // One teacher visits the live views sequentially while all students stay connected.
      const programs = students.map((_, i) => `print(${65001 + i})`);
      await Promise.all(students.map(({ page }, i) => typeCode(page, programs[i]!)));
      await Promise.all(students.map(({ page }, i) => run(page, String(65001 + i))));
      for (const [i, student] of students.entries()) {
        if (i) await select(student.membership);
        await expectLive(materialId);
        await expectMirror(teacher, 65001 + i);
        log(`Verified learner ${i + 1}/${size}, code and Python output ${65001 + i}`);
      }
      await capture('class-live');
      if (size === 1) {
        // Close the foreground tab while the original tab is still hidden.
        // Recovery must not depend on the student typing or refocusing.
        await studentTabVisibility(first.page, false);
        await studentTabVisibility(duplicate.page, true);
        await selected(duplicate.events, materialId);
        await expect.poll(() => first.events.source?.selected).toBe(false);
        await expect(teacher.getByTestId('mirrored-terminal').filter({ visible: true }).first()).toContainText('64001');
        const closed = Date.now();
        await duplicate.page.close();
        await selected(first.events, materialId);
        await expectMirror(teacher, 65001);
        log(`Foreground closure restored original terminal in ${Date.now() - closed} ms`);
        await capture('foreground-closed');
      } else {
        await duplicate.page.close();
      }
      await expectLive(materialId);
      await expectMirror(teacher, 65000 + size);
      if (size > 1) {
        await teacher.getByRole('button', { name: /^Switch student,/ }).click();
        await expect(teacher.getByRole('dialog')).toContainText(counts);
        await capture('class-roster');
      }
      await expectStoredClassDrafts(students.map(s => s.membership), materialId, programs);
      expect(teacherEvents.rateLimited).toBe(0);
      expect(students.map(s => s.events.rateLimited)).toEqual(students.map(() => 0));
      log(`${counts}. All ${size} saved drafts matched.`);
    } finally {
      await Promise.all([teacher.context(), ...students.map(s => s.page.context())].map(context => context.close()));
    }
  });
}

// The headless shell emulates focus on all pages. With locally installed
// Chrome, also exercise native focus transitions between visible windows.
if (process.env.COVE_E2E_CHROME_FOCUS === '1') {
  test.use({ channel: 'chrome' });
  test('student tabs switch via browser focus before the teacher opens Live', async ({ browser }, info) => {
    const { scope, classId, students, teacher, materialId, secondProgrammingMaterialId, roster, counts } =
      await openLargeClass(browser, undefined, 1, true);
    const first = students[0]!;
    const context = first.page.context();
    const other = await context.newPage();
    const dashboard = await context.newPage();
    const secondEvents = observe(other);
    const dashboardEvents = observe(dashboard);
    const pages = [first.page, other, dashboard];
    const focus = async (page: Page) => {
      await page.bringToFront();
      await expect.poll(() => Promise.all(pages.map(p => p.evaluate(() => document.hasFocus() && !document.hidden))),
        { timeout: 10_000 }).toEqual(pages.map(p => p === page));
    };
    try {
      await other.goto(routes.academyLearnExercise(scope.slug, secondProgrammingMaterialId, { classId }));
      await expect.poll(() => visibleCode(other)).toBeTruthy();
      await dashboard.goto(routes.academy(scope.slug));
      await expect.poll(() => dashboardEvents.source).toBeDefined();
      // Disable emulation after navigation has created the final renderer.
      for (const page of pages) {
        const session = await context.newCDPSession(page);
        await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
      }
      await focus(first.page);
      await expect.poll(() => first.events.source, { timeout: 10_000 }).toMatchObject({ selected: true, materialId });
      await focus(dashboard);
      await expect.poll(() => dashboardEvents.source, { timeout: 10_000 }).toMatchObject({ selected: true, materialId: null });
      await expect(roster).toHaveText('1 online · 0 offline · 0 solving', { timeout: 10_000 });
      await focus(other);
      await expect.poll(() => secondEvents.source, { timeout: 10_000 }).toMatchObject({ selected: true, materialId: secondProgrammingMaterialId });
      await expect(roster).toHaveText(counts);
      await typeCode(other, 'print(72002)');
      await run(other, '72002');
      await teacher.getByRole('button', { name: /^Switch student,/ }).click();
      const href = routes.academyTeachStudentLive(scope.slug, classId, first.membership);
      await teacher.getByRole('dialog').locator(`a[href="${href}"]`).first().click();
      const monitor = teacher.getByTestId('programming-monitor');
      await expect(monitor).toHaveAttribute('data-displayed-material', secondProgrammingMaterialId);
      await expectMirror(teacher, 72002);
      for (const [page, name] of [[other, 'student'], [teacher, 'teacher']] as const) {
        const path = resolve('outputs/student-multi-tab', `chrome-${name}.png`);
        await page.screenshot({ path, animations: 'disabled' });
        await info.attach(name, { path, contentType: 'image/png' });
      }
      const revision = secondEvents.source!.sourceRevision;
      await focus(first.page);
      await expect.poll(() => first.events.source?.sourceRevision).toBeGreaterThan(revision);
      expect(first.events.source).toMatchObject({ selected: true, materialId });
      await teacher.getByRole('button', { name: 'Return to live', exact: true }).click();
      await expect(monitor).toHaveAttribute('data-displayed-material', materialId);
      await typeCode(first.page, 'print(73001)');
      await run(first.page, '73001');
      await expectMirror(teacher, 73001);
      await expect(roster).toHaveText(counts);
    } finally {
      await Promise.all([teacher.context().close(), context.close()]);
    }
  });
}

type CodeCell = { lineNumber: number; column: number };
async function editorCell(page: Page, cell: CodeCell) {
  return page.evaluate(cell => {
    type Editor = {
      getDomNode(): HTMLElement | null;
      getPosition(): { lineNumber: number; column: number } | null;
      getScrolledVisiblePosition(cell: CodeCell): { left: number; top: number; height: number } | null;
    };
    const { monaco } = window as unknown as { monaco: { editor: { getEditors(): Editor[] } } };
    const editor = monaco.editor.getEditors().find(e => e.getDomNode()?.getClientRects().length)!;
    const rect = editor.getDomNode()!.getBoundingClientRect();
    const pixel = editor.getScrolledVisiblePosition(cell)!;
    return { x: rect.x + pixel.left, y: rect.y + pixel.top, height: pixel.height, caret: editor.getPosition() };
  }, cell);
}

// The editor shares the mouse arrow. The blinking insertion point is local.
// Measure the arrow tip against the receiver's independently laid out character.
async function expectPeerArrow(receiver: Page, cell: CodeCell) {
  const arrow = receiver.locator('[data-testid="peer-pointer"][data-peer-surface="editor"]');
  await expect(arrow).toBeVisible({ timeout: 5_000 });
  const to = await editorCell(receiver, cell);
  let error = Infinity;
  await expect.poll(async () => {
    const box = await arrow.boundingBox();
    if (!box) return Infinity;
    // The 20px SVG has its tip at (4.5, 2.5) in a 24-unit viewBox.
    error = Math.max(Math.abs(box.x + 4.5 * (20 / 24) - (to.x + 1)),
      Math.abs(box.y + 2.5 * (20 / 24) - (to.y + to.height / 2)));
    return error;
  }, { timeout: 2_500, intervals: [50, 100] }).toBeLessThanOrEqual(2);
  return { x: to.x, error };
}

async function checkPeerPosition(sender: Page, receiver: Page, cell: CodeCell, label: string) {
  const from = await editorCell(sender, cell);
  await sender.mouse.click(from.x + 1, from.y + from.height / 2);
  expect((await editorCell(sender, cell)).caret).toMatchObject(cell);
  const { x, error } = await expectPeerArrow(receiver, cell);
  expect(Math.abs(x - from.x)).toBeGreaterThan(20);
  await expect(receiver.locator('.cove-peer-cursor')).toHaveCount(0);
  console.log(label, { ...cell, error });
}

test('teacher tabs for different students keep code, cursors and terminals separate', async ({ browser }, info) => {
  const size = process.env.COVE_E2E_TEACHER_CLASS_SIZE === '20' ? 20 : 2;
  const { scope, classId, materialId, students, teacher, counts, teacherEvents } = await openLargeClass(browser, undefined, size);
  const context = teacher.context();
  const second = await context.newPage();
  const secondEvents = observe(second);
  const tabs = [teacher, second];
  const [a, b] = [students[0]!.page, students[1]!.page];
  const live = async (tab: Page) => {
    await expect(tab.getByTestId('observation-connection').filter({ visible: true }).first()).toHaveText('Live');
    await expect(tab.getByTestId('classroom-live-counts').filter({ visible: true }).first()).toHaveText(counts);
  };
  const capture = async (page: Page, name: string) => {
    const path = resolve('outputs/teacher-tabs', size + '-' + name + '.png');
    await page.screenshot({ path, animations: 'disabled', caret: 'initial' });
    await info.attach(name, { path, contentType: 'image/png' });
  };
  const program = (student: number, n: number) => [
    '# Learner ' + student, 'first = ' + n, 'second = 7', 'total = first + second', 'print(total)',
  ].join('\n');
  const [one, two] = [program(1, 1200), program(2, 2300)];
  try {
    await Promise.all(tabs.map(async (tab, i) => {
      await tab.setViewportSize({ width: 1280, height: 880 });
      await tab.goto(routes.academyTeachStudentLive(scope.slug, classId, students[i]!.membership));
      await live(tab);
      await expect.poll(() => visibleCode(tab)).toBeTruthy();
      if (process.env.COVE_E2E_CHROME_FOCUS === '1') {
        await (await context.newCDPSession(tab)).send('Emulation.setFocusEmulationEnabled', { enabled: false });
      }
    }));
    const focus = async (page: Page) => {
      await page.bringToFront();
      if (process.env.COVE_E2E_CHROME_FOCUS === '1') {
        const open = tabs.filter(tab => !tab.isClosed());
        await expect.poll(() => Promise.all(open.map(tab => tab.evaluate(() => document.hasFocus()))))
          .toEqual(open.map(tab => tab === page));
      }
    };
    await focus(teacher);
    const starts = [teacherEvents.watchStarts, secondEvents.watchStarts];
    await Promise.all([typeCode(a, one), typeCode(b, two)]);
    await Promise.all([run(a, '1207'), run(b, '2307')]);
    for (const [i, tab] of tabs.entries()) {
      await expect.poll(() => visibleCode(tab)).toBe(i ? two : one);
      await expect(tab.getByTestId('mirrored-terminal').filter({ visible: true }).first())
        .toContainText(i ? '2307' : '1207');
    }
    const memberships = students.slice(0, 2).map(student => student.membership);
    await expectStoredClassDrafts(memberships, materialId, [one, two]);
    // The teacher's other tab is in the background while the students move.
    await checkPeerPosition(a, teacher, { lineNumber: 4, column: 9 }, 'Learner 1 to teacher A');
    await checkPeerPosition(b, second, { lineNumber: 5, column: 7 }, 'Learner 2 to teacher B');
    await expectPeerArrow(teacher, { lineNumber: 4, column: 9 });
    await capture(teacher, 'teacher-a');
    await capture(a, 'learner-1-sender');
    await focus(second);
    await capture(second, 'teacher-b');
    // Resizing the live pane should reproject a stationary student's arrow.
    const before = await editorCell(second, { lineNumber: 5, column: 7 });
    await second.setViewportSize({ width: 1600, height: 950 });
    await expect.poll(async () => Math.abs((await editorCell(second, { lineNumber: 5, column: 7 })).x - before.x))
      .toBeGreaterThan(20);
    await expectPeerArrow(second, { lineNumber: 5, column: 7 });

    await checkPeerPosition(second, b, { lineNumber: 4, column: 17 }, 'Teacher B to learner 2');
    await expect(a.getByTestId('peer-pointer')).toHaveCount(0);
    await capture(b, 'learner-2');
    await focus(teacher);
    await checkPeerPosition(teacher, a, { lineNumber: 3, column: 10 }, 'Teacher A to learner 1');
    await expectPeerArrow(b, { lineNumber: 4, column: 17 });
    await capture(a, 'learner-1');
    await expect(a.getByTestId('peer-pointer')).toHaveCount(0, { timeout: 5_000 });
    await expect(b.getByTestId('peer-pointer')).toHaveCount(0, { timeout: 5_000 });
    await expectPeerArrow(teacher, { lineNumber: 4, column: 9 });
    await expectPeerArrow(second, { lineNumber: 5, column: 7 });
    await expect.poll(() => visibleCode(b)).toBe(two);
    await expect.poll(() => visibleCode(a)).toBe(one);
    expect([teacherEvents.watchStarts, secondEvents.watchStarts]).toEqual(starts);
    await teacher.close();
    await focus(second);
    await live(second);
    await typeCode(second, 'print(2308)');
    await expect.poll(() => visibleCode(b)).toBe('print(2308)');
    await run(b, '2308');
    await expectMirror(second, 2308);
    expect(await visibleCode(a)).toBe(one);
    expect(secondEvents.watchStarts).toBe(starts[1]);
    await expectStoredClassDrafts(memberships, materialId, [one, 'print(2308)']);
    // Point to the same digit from each side for a direct visual comparison.
    const digit = { lineNumber: 1, column: 7 };
    await checkPeerPosition(b, second, digit, 'Learner 2 after teacher A closed');
    await checkPeerPosition(second, b, digit, 'Teacher B after teacher A closed');
    await capture(second, 'after-a-closed');
    await capture(b, 'learner-2-after-a-closed');
  } finally {
    await Promise.all([context.close(), ...students.map(student => student.page.context().close())]);
  }
});

test('18 students work concurrently and stay connected through 31 idle minutes', async ({ browser }) => {
  test.skip(process.env.COVE_E2E_REAL_IDLE !== '1', 'Run the elapsed-time classroom check explicitly.');
  test.setTimeout(55 * 60_000);
  const { scope, classId, students, teacher, teacherEvents, counts, roster } = await openLargeClass(browser, 900);
  const first = students[0]!;
  const select = async (membership: string) => {
    await teacher.getByRole('button', { name: /^Switch student,/ }).click();
    const href = routes.academyTeachStudentLive(scope.slug, classId, membership);
    await teacher.getByRole('dialog').locator('a[href="' + href + '"]').first().click();
    await expect(teacher).toHaveURL(studio + href);
  };
  await select(first.membership);
  const runClassRound = async (base: number) => {
    await Promise.all(students.map(({ page }, i) => typeCode(page, 'print(' + (base + i) + ')')));
    await Promise.all(students.map(({ page }, i) => run(page, String(base + i))));
    for (const [i, student] of students.entries()) {
      if (i > 0) await select(student.membership);
      await expectMirror(teacher, base + i);
    }
    await select(first.membership);
    await expectMirror(teacher, base);
    console.log('All 18 distinct editors and Python outputs matched on the teacher screen for round ' + base);
  };
  await runClassRound(81001);
  const participants = [teacherEvents, ...students.map(s => s.events)];
  const snapshot = () => participants.map(e => ({
    active: e.active.size, joins: e.joins, leaves: e.leaves,
    watches: e.watchStarts, pages: e.documents, closes: e.closedTransports,
  }));
  await expect.poll(() => participants.map(e => e.active.size)).toEqual([3, ...students.map(() => 1)]);
  const initial = snapshot();
  const channels = participants.flatMap(e => [...e.active]);
  const status = teacher.getByTestId('observation-connection');
  await expect(status).toHaveText('Live');
  await expect(roster).toHaveText(counts);
  const idleSince = Date.now();
  console.log('Starting the 31-minute idle period with ' + channels.length + ' original connections.');
  for (const minutes of [5, 16, 31]) {
    await teacher.waitForTimeout(Math.max(0, idleSince + minutes * 60_000 - Date.now()));
    await expect(roster).toHaveText(counts);
    await expect(status).toHaveText('Live');
    expect(snapshot()).toEqual(initial);
    console.log('Elapsed idle minutes: %d. All 18 are online, the teacher is live, and all original connections remain.', minutes);
  }
  expect(channels.filter(c => c.renewals > 0)).toHaveLength(channels.length);
  await typeCode(teacher, 'print(81999)');
  await expect.poll(() => visibleCode(first.page)).toBe('print(81999)');
  const editor = await first.page.locator('.monaco-editor .view-lines').first().boundingBox();
  expect(editor).not.toBeNull();
  const pointer = teacher.locator('[data-testid="peer-pointer"][data-peer-surface="editor"]').first();
  let movement = 0;
  await expect.poll(async () => {
    await first.page.mouse.move(editor!.x + 45 + (++movement % 2), editor!.y + Math.min(12, editor!.height / 3));
    return pointer.isVisible();
  }, { intervals: [150], timeout: 15_000 }).toBe(true);
  expect(snapshot()).toEqual(initial);
  console.log('The first teacher edit reached the student, and the student mouse pointer appeared on the teacher screen.');
  await runClassRound(82001);
  // A teacher switch starts a new watch deliberately. Each learner's connection
  // and page must still be the one they had before the pause.
  expect(snapshot().slice(1)).toEqual(initial.slice(1));
  await expect(roster).toHaveText(counts);
  await expect(status).toHaveText('Live');
  console.log('All %d original channels renewed; all 18 students returned and ran new code.', channels.length);
});

test('one teacher watches 18 student editors simultaneously during concurrent runs', async ({ browser }) => {
  test.skip(process.env.COVE_E2E_PARALLEL_WATCHES !== '1', 'Run the large classroom browser check explicitly.');
  test.setTimeout(20 * 60_000);
  const { scope, classId, materialId, students, teacher } = await openLargeClass(browser);
  const context = teacher.context();
  await teacher.close();
  const watches: Array<{ tab: Page; events: ReturnType<typeof observe> }> = [];
  for (let start = 0; start < students.length; start += 2) {
    const pairs = await Promise.all(students.slice(start, start + 2).map(async student => {
      const tab = await context.newPage();
      const events = observe(tab);
      await tab.goto(routes.academyTeachStudentLive(scope.slug, classId, student.membership));
      await expect(tab.getByTestId('observation-connection').filter({ visible: true }).first()).toHaveText('Live');
      await expect.poll(() => visibleCode(tab)).toBeTruthy();
      return { tab, events };
    }));
    watches.push(...pairs);
    if (watches.length % 6 === 0) console.log('Live teacher views open: ' + watches.length);
  }
  const participants = [...watches, ...students];
  const connectionCounts = () => participants.map(({ events }) => ({
    open: events.active.size, joins: events.joins, leaves: events.leaves,
    pages: events.documents, watches: events.watchStarts,
  }));
  const initialStatuses = await Promise.all(watches.map(({ tab }) =>
    tab.getByTestId('observation-connection').filter({ visible: true }).first().innerText()));
  console.log('Teacher views Live immediately before typing: %d of %d.', initialStatuses.filter(status => status === 'Live').length, watches.length);
  const before = connectionCounts();
  expect(before.every(participant => participant.open > 0)).toBe(true);
  console.log('One teacher has 18 open live editor tabs. Starting simultaneous student edits and runs.');
  for (const base of [83001, 84001]) {
    const edits = await Promise.allSettled(students.map(({ page }, i) => typeCode(page, 'print(' + (base + i) + ')')));
    const failedEdits = edits.flatMap((edit, i) => edit.status === 'rejected' ? [i] : []);
    if (failedEdits.length) {
      const editors = await Promise.all(failedEdits.map(async i =>
        ({ student: i + 1, expected: 'print(' + (base + i) + ')', actual: await visibleCode(students[i]!.page) })));
      console.log('Student editors after input timed out: ' + JSON.stringify(editors));
      throw new Error('Student input failed: ' + JSON.stringify(editors));
    }
    await Promise.all(students.map(({ page }, i) => run(page, String(base + i))));
    const matches = await Promise.allSettled(watches.map(async ({ tab }, i) => {
      await expectMirror(tab, base + i);
      await expect(tab.getByTestId('observation-connection').filter({ visible: true }).first()).toHaveText('Live');
    }));
    const missed = matches.flatMap((result, i) => result.status === 'rejected' ? [i] : []);
    console.log('Teacher views matching code, output and Live status: %d of %d.', watches.length - missed.length, watches.length);
    const changed = connectionCounts().flatMap((current, i) => isDeepStrictEqual(current, before[i]) ? [] : [{
      participant: i < watches.length ? 'teacher' : 'student', number: i % watches.length + 1, before: before[i], current,
    }]);
    if (missed.length || changed.length) {
      const rows = await Promise.all(students.map(async ({ page }, i) => {
        const teacherTab = watches[i]!.tab;
        const expected = 'print(' + (base + i) + ')';
        const token = (await browserSession(page)).access_token;
        const [studentCode, teacherCode, terminal, badge, workspace] = await Promise.all([
          visibleCode(page), visibleCode(teacherTab),
          teacherTab.getByTestId('mirrored-terminal').filter({ visible: true }).first().textContent({ timeout: 4_000 }).catch(() => null),
          teacherTab.getByTestId('observation-connection').filter({ visible: true }).first().textContent({ timeout: 4_000 }).catch(() => null),
          page.request.post(rpc + '/learn/getExerciseWorkspace', { headers: { Authorization: 'Bearer ' + token },
            data: { json: { academyId: scope.id, classId, materialId } } }),
        ]);
        const saved = workspace.ok() ? (await workspace.json()).json.draft?.code : 'HTTP ' + workspace.status();
        return { number: i + 1, expected, studentCode, teacherCode, saved,
          teacherHasOutput: terminal?.includes(String(base + i)) ?? false, badge };
      }));
      const endedWatches = watches.map(({ events }, i) => ({ student: i + 1, reasons: events.endedReasons,
        teacherRejected: events.rejected, studentRejected: students[i]!.events.rejected }));
      console.log('Concurrent classroom comparison: ' + JSON.stringify({ rows, changed, endedWatches }));
    }
    expect(missed.map(i => i + 1), 'Student numbers with missing teacher updates').toEqual([]);
    expect(watches.flatMap(({ tab }) => tab.workers().filter(worker => worker.url().includes('/pyodide-worker.js')))).toHaveLength(0);
    const programs = students.map((_, i) => 'print(' + (base + i) + ')');
    await expectStoredClassDrafts(students.map(student => student.membership), materialId, programs);
    console.log('PostgreSQL contains all 18 programs for round ' + base);
    // The edits and real Python runs above are simultaneous. Verify the ordinary
    // workspace reads separately without adding a second classroom of page loads.
    for (let start = 0; start < students.length; start += 3) {
      await Promise.all(students.slice(start, start + 3).map(async ({ page }, offset) => {
        const token = (await browserSession(page)).access_token;
        const response = await page.request.post(rpc + '/learn/getExerciseWorkspace', {
          headers: { Authorization: 'Bearer ' + token }, data: { json: { academyId: scope.id, classId, materialId } },
        });
        expect(response.ok()).toBe(true);
        const expected = programs[start + offset]!;
        expect((await response.json()).json.draft?.code).toBe(expected);
        expect(await visibleCode(page)).toBe(expected);
      }));
    }
    expect(changed, 'Monitoring connections or watch sessions changed during the round').toEqual([]);
    expect(connectionCounts(), 'Every session stayed connected while checking saved work').toEqual(before);
    console.log('All 18 teacher tabs, student editors and saved drafts matched for round ' + base);
  }
  const privateTab = watches[0]!.tab;
  await privateTab.getByRole('tab', { name: 'Your run', exact: true }).click();
  await run(privateTab, '84001');
  expect(privateTab.workers().some(worker => worker.url().includes('/pyodide-worker.js'))).toBe(true);
  await expect(students[0]!.page.getByTestId('terminal')).toContainText('84001');
});
