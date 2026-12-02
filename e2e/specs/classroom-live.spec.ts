import { test, expect } from '@playwright/test';
import { routes } from '../../packages/web/src/lib/routes';

import { enter, fixture, provider, visibleCode } from '../support/classroom-live';

test('teacher roster filters keep a quiet student visible and watchable', async ({ page, browser, request }, info) => {
  const owner = await fixture(request, 'lab_head');
  const [teacher, reader, signedIn] = await Promise.all([
    fixture(request, 'tutor', owner.id),
    fixture(request, 'student', owner.id, 'Quiet Reader'),
    fixture(request, 'student', owner.id, 'Signed In Student'),
  ]);
  const contexts = await Promise.all([owner, reader, signedIn].map(() => browser.newContext({ baseURL: 'http://127.0.0.1:3309' })));
  try {
    await enter(await contexts[0]!.newPage(), owner);
    await enter(page, teacher);
    const readerPage = await contexts[1]!.newPage();
    await enter(readerPage, reader);
    await enter(await contexts[2]!.newPage(), signedIn);
    const setup = await request.post(`${provider}/fixtures/${owner.id}/classroom`, {
      data: { studentFixtureId: reader.id, reviewStudentFixtureId: signedIn.id, teacherFixtureId: teacher.id },
    });
    expect(setup.ok(), await setup.text()).toBe(true);
    const { classes, materialId } = await setup.json() as { classes: { id: string }[]; materialId: string };
    const classId = classes[0]!.id;
    const slug = teacher.academy.slug;
    await readerPage.goto(routes.academyLearnExercise(slug, materialId, { classId }));
    await page.goto(routes.academyTeachClass(slug, classId));

    const filters = page.getByRole('group', { name: 'All', exact: true });
    await expect(filters.getByRole('button')).toHaveText(['All', 'Online', 'Solving', 'Offline']);
    const quiet = page.getByRole('row', { name: /Quiet Reader/ });
    const online = page.getByRole('row', { name: /Signed In Student/ });
    await expect(quiet.getByText('Solving', { exact: true })).toBeVisible();
    await expect(quiet.getByRole('link', { name: 'Open live', exact: true })).toBeVisible();
    await expect(online.getByText('Online', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('teacher-roster-without-idle.png'), fullPage: true, caret: 'initial' });

    await filters.getByRole('button', { name: 'Online', exact: true }).click();
    await expect(quiet).toBeVisible();
    await expect(online).toBeVisible();
    await filters.getByRole('button', { name: 'Solving', exact: true }).click();
    await expect(quiet.getByRole('link', { name: 'Open live', exact: true })).toBeVisible();
    await expect(online).toHaveCount(0);
    await contexts[2]!.close();
    await filters.getByRole('button', { name: 'Offline', exact: true }).click();
    await expect(online.getByText('Offline', { exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(quiet).toHaveCount(0);

    await filters.getByRole('button', { name: 'Solving', exact: true }).click();
    await expect.poll(() => visibleCode(readerPage)).toBeTruthy();
    await quiet.getByRole('link', { name: 'Open live', exact: true }).click();
    await expect(page.getByTestId('observation-connection')).toHaveText('Live');
    await expect.poll(() => visibleCode(page)).toBe(await visibleCode(readerPage));
  } finally { await Promise.all(contexts.map(context => context.close())); }
});

for (const role of ['lab_head', 'instructor', 'tutor'] as const) {
  test(`${role}: classroom keeps live counts and transports while switching students`, async ({ page, browser, request }, info) => {
    test.setTimeout(600_000);
    const ownerContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3309' });
    const firstContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3309' });
    const secondContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3309' });
    let opened = 0, closed = 0;
    let activity: ReturnType<typeof setInterval> | undefined;
    page.on('websocket', socket => {
      if (!socket.url().includes('/socket.io')) return;
      // A transport can also carry the academy-wide notifications namespace
      // after the classroom exits. Count the actual monitoring joins and leaves.
      let joined = false;
      const leave = () => {
        if (joined) closed++;
        joined = false;
      };
      const packet = ({ payload }: { payload: string | Buffer }) => {
        if (typeof payload === 'string' && payload.startsWith('41/monitoring')) leave();
      };
      socket.on('framesent', frame => {
        if (typeof frame.payload === 'string' && frame.payload.startsWith('40/monitoring,') && !joined) {
          joined = true;
          opened++;
        }
        packet(frame);
      });
      socket.on('framereceived', packet);
      socket.on('close', leave);
    });
    try {
      const owner = await ownerContext.newPage();
      const ownerFixture = await fixture(request, 'lab_head'); await enter(owner, ownerFixture);
      const firstFixture = await fixture(request, 'student', ownerFixture.id, 'Live One');
      const secondFixture = await fixture(request, 'student', ownerFixture.id, 'Live Two');
      const first = await firstContext.newPage(), second = await secondContext.newPage();
      await enter(first, firstFixture); await enter(second, secondFixture);
      const staff = role === 'lab_head' ? ownerFixture : await fixture(request, role, ownerFixture.id);
      await enter(page, staff);
      const setup = await request.post(`${provider}/fixtures/${ownerFixture.id}/classroom`, { data: { studentFixtureId: firstFixture.id, reviewStudentFixtureId: secondFixture.id, teacherFixtureId: role === 'tutor' ? staff.id : undefined } });
      expect(setup.ok(), await setup.text()).toBe(true);
      const data = await setup.json() as { classes: Array<{ id: string }>; materialId: string; writtenMaterialId: string; studentMembershipId: string; reviewStudentMembershipId: string };
      const classId = data.classes[0].id, slug = staff.academy.slug;
      await first.goto(routes.academyLearnMaterial(slug, data.writtenMaterialId, 'WRITTEN_RESPONSE', { classId }));
      await second.goto(routes.academyLearnMaterial(slug, data.writtenMaterialId, 'WRITTEN_RESPONSE', { classId }));
      await first.locator('textarea').first().fill('LIVE ONE 1');
      await second.locator('textarea').first().fill('LIVE TWO 1');
      activity = setInterval(() => {
        void Promise.all([first.keyboard.press('Shift'), second.keyboard.press('Shift')]).catch(() => undefined);
      }, 10_000);
      await page.goto(routes.academyClassroom(slug, classId));
      const counts = page.getByTestId('classroom-live-counts');
      await expect(counts).toHaveText('2 online · 0 offline · 2 solving');
      await expect(page.getByRole('complementary', { name: 'Lessons', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Tutoring', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Student history', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Show answer', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Grade submission', exact: true }).click();
      await page.getByTestId('inline-tutoring').getByRole('button').filter({ hasText: 'Live Two' }).first().click();
      await expect(page.getByTestId('tutor-student-work')).toBeVisible();
      await expect.poll(() => visibleCode(page), { timeout: 90_000 }).toContain('OFFLINE STUDENT SUBMISSION');
      await page.getByRole('button', { name: /^Switch student,/ }).click();
      await page.getByRole('button', { name: 'Teach this class', exact: true }).click();
      await expect(page.getByTestId('inline-tutoring')).toHaveCount(0);
      const classSockets = opened, classClosed = closed; // The separate landing-page connection has already closed.
      await page.getByRole('button', { name: 'Next lesson', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Explain your addition', exact: true })).toBeVisible();
      expect(opened).toBe(classSockets); expect(closed).toBe(classClosed);
      const switcher = () => page.getByRole('button', { name: /^Switch student,/ });
      const choose = async (id: string) => {
        await switcher().click();
        const menu = page.getByRole('dialog');
        await expect(menu.getByText('Open history', { exact: true })).toHaveCount(0);
        await menu.locator(`a[href="${routes.academyTeachStudentLive(slug, classId, id)}"]`).getByText('Open live', { exact: true }).click();
        await expect(page).toHaveURL(new RegExp('/students/' + id + '/live$'));
      };
      await choose(data.studentMembershipId);
      const answer = page.getByTestId('observed-manual-workspace').locator('textarea');
      await expect(answer).toHaveValue('LIVE ONE 1');
      await first.locator('textarea').first().fill('LIVE ONE 2'); await expect(answer).toHaveValue('LIVE ONE 2');
      const watchingSockets = opened;
      if (role === 'lab_head') {
        await page.getByRole('button', { name: 'Tutoring', exact: true }).click();
        await page.getByTestId('inline-tutoring').getByRole('button').filter({ hasText: 'Live One' }).first().click();
        await expect(page.getByTestId('inline-tutoring')).toBeVisible();
        await switcher().click();
        await page.getByRole('dialog').getByRole('button', { name: /Live One/ }).click();
        await expect(page.getByTestId('inline-tutoring')).toHaveCount(0);
        await expect(answer).toBeVisible();
      }

      for (let i = 0; i < 3; i++) { await switcher().click(); await page.keyboard.press('Escape'); }
      expect(opened).toBe(watchingSockets); expect(closed).toBe(classClosed);
      // Re-selecting the current student closes a tutoring overlay and keeps live mode.
      await switcher().click();
      await page.getByRole('dialog').getByRole('button', { name: /Live One/ }).click();
      await first.locator('textarea').first().fill('LIVE ONE 3'); await expect(answer).toHaveValue('LIVE ONE 3');
      await choose(data.reviewStudentMembershipId); await expect(answer).toHaveValue('LIVE TWO 1');
      await second.locator('textarea').first().fill('LIVE TWO 2'); await expect(answer).toHaveValue('LIVE TWO 2');
      await choose(data.studentMembershipId); await expect(answer).toHaveValue('LIVE ONE 3');
      expect(opened).toBe(watchingSockets); expect(closed).toBe(classClosed);
      await switcher().click(); await page.getByRole('button', { name: 'Teach this class', exact: true }).click();
      await expect(page).toHaveURL(new RegExp('/classroom/' + data.writtenMaterialId + '$'));
      await expect(counts).toHaveText('2 online · 0 offline · 2 solving');
      expect(opened).toBe(watchingSockets); expect(closed).toBe(classClosed);
      if (role === 'lab_head') {
        await first.goto(routes.academyLearnMaterial(slug, data.materialId, 'PROGRAMMING_EXERCISE', { classId }));
        await expect(first.locator('.monaco-editor').first()).toBeVisible({ timeout: 90_000 });
        await visibleCode(first, '# CLASSROOM LIVE A\nprint(101)\n');
        await choose(data.studentMembershipId);
        await expect(page.getByTestId('observation-connection')).toContainText('Live', { timeout: 90_000 });
        await expect.poll(() => visibleCode(page), { timeout: 90_000 }).toContain('CLASSROOM LIVE A');
        const codingSockets = opened;
        await choose(data.reviewStudentMembershipId); await expect(answer).toHaveValue('LIVE TWO 2');
        await choose(data.studentMembershipId);
        await expect(page.getByTestId('observation-connection')).toContainText('Live');
        await visibleCode(first, '# CLASSROOM LIVE B\nprint(102)\n');
        await expect.poll(() => visibleCode(page)).toContain('CLASSROOM LIVE B');
        expect(opened).toBe(codingSockets); expect(closed).toBe(classClosed);
        await switcher().click(); await page.getByRole('button', { name: 'Teach this class', exact: true }).click();
        await expect(page).toHaveURL(new RegExp('/classroom/' + data.writtenMaterialId + '$'));
      }
      await page.screenshot({ path: info.outputPath('classroom-live-desktop.png') });
      await page.setViewportSize({ width: 390, height: 844 });
      await switcher().click(); await expect(page.getByRole('dialog')).toBeVisible();
      await page.screenshot({ path: info.outputPath('classroom-live-mobile.png') });
      await page.keyboard.press('Escape');
      if (role === 'lab_head') {
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.context().setOffline(true);
        await expect(counts).toContainText('—');
        await page.context().setOffline(false);
        await expect(counts).toHaveText('2 online · 0 offline · 2 solving', { timeout: 45_000 });
        await choose(data.studentMembershipId);
        await expect(page.getByTestId('observation-connection')).toContainText('Live', { timeout: 45_000 });
        await visibleCode(first, '# CLASSROOM RECOVERED\nprint(103)\n');
        await expect.poll(() => visibleCode(page)).toContain('CLASSROOM RECOVERED');
        await switcher().click(); await page.getByRole('button', { name: 'Teach this class', exact: true }).click();
        await expect(page).toHaveURL(new RegExp('/classroom/' + data.writtenMaterialId + '$'));
      }
      await first.keyboard.press('Shift'); await second.keyboard.press('Shift');
      await expect(counts).toHaveText('2 online · 0 offline · 2 solving');
      const old = await counts.textContent();
      clearInterval(activity);
      await secondContext.close();
      await expect(counts).toHaveText('1 online · 1 offline · 1 solving', { timeout: 45_000 });
      expect(old).toBe('2 online · 0 offline · 2 solving');
      await switcher().click();
      const offlineStudent = page.getByRole('dialog').getByRole('listitem').filter({ hasText: 'Live Two' });
      await expect(offlineStudent.getByRole('button', { name: 'Open live', exact: true })).toBeDisabled();
      await expect(offlineStudent.getByRole('link')).toHaveCount(0);
      await page.keyboard.press('Escape');
      const socketsBeforeExit = opened;
      await page.getByRole('link', { name: 'Back to class', exact: true }).click();
      // The roster may open its own connection; every earlier class transport must close.
      await expect.poll(() => closed).toBeGreaterThanOrEqual(socketsBeforeExit);
    } finally { clearInterval(activity); await ownerContext.close(); await firstContext.close(); await secondContext.close(); }
  });
}
