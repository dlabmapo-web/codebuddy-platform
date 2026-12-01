import { test, expect, type Locator, type Page, type APIRequestContext } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { routes } from '../../packages/web/src/lib/routes';
const provider='http://127.0.0.1:4320';
type Fixture={id:string;academy:{id:string;slug:string}};
async function fixture(request:APIRequestContext,role:string,parentFixtureId?:string):Promise<Fixture>{
  const result=await request.post(provider+'/fixtures',{data:{role,parentFixtureId}});
  expect(result.ok(),await result.text()).toBe(true); return result.json();
}
async function enter(page:Page,fixture:Fixture){
  await page.context().addCookies([{name:'i18next',value:'en',url:'http://127.0.0.1:3309'}]);
  const response=await page.request.get('/sso/start',{maxRedirects:0,timeout:180_000});
  const target=new URL(response.headers().location!); target.searchParams.set('fixture',fixture.id);
  await page.goto(provider+'/os/authorize?'+target.searchParams);
  await expect(page).toHaveURL(/\/(?:academy\/|admin(?:\/|$))/);
}

async function renderedContrast(locator: Locator, placeholder = false) {
  return locator.evaluate((element, usePlaceholder) => {
    const document = element.ownerDocument;
    const view = document.defaultView!;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext('2d', { willReadFrequently: true })!;
    const surfaces: string[] = [];
    for (let layer: Element | null = element; layer;) {
      const layerView: Window = layer.ownerDocument.defaultView!;
      surfaces.unshift(layerView.getComputedStyle(layer).backgroundColor);
      layer = layer.parentElement ?? layerView.frameElement;
    }
    paint.fillStyle = '#0e1117';
    paint.fillRect(0, 0, 1, 1);
    const fill = (color: string) => {
      paint.fillStyle = color;
      paint.fillRect(0, 0, 1, 1);
    };
    surfaces.forEach(fill);
    const luminance = () => {
      const [red, green, blue] = paint.getImageData(0, 0, 1, 1).data;
      return [red, green, blue].reduce((sum, byte, index) => {
        const channel = byte / 255;
        const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        return sum + [0.2126, 0.7152, 0.0722][index] * linear;
      }, 0);
    };
    const background = luminance();
    const foreground = view.getComputedStyle(element, usePlaceholder ? '::placeholder' : null);
    paint.globalAlpha = Number(foreground.opacity);
    fill(foreground.color);
    const text = luminance();
    return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
  }, placeholder);
}

test('Dark Learn text reaches readable contrast', async ({ page, browser, request }, testInfo) => {
  const author = await fixture(request, 'lab_head');
  const learner = await fixture(request, 'student', author.id);
  const origin = 'http://127.0.0.1:3309';
  const teacher = await browser.newPage({ baseURL: origin });
  try {
    await enter(teacher, author);
  } finally {
    await teacher.close();
  }
  const setCookie = (name: string, value: string) => page.context().addCookies([{ name, value, url: origin }]);
  await setCookie('cove-theme', 'dark');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await enter(page, learner);
  await page.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', (route) =>
    route.fulfill({
      path: resolve('e2e/fixtures/lecture-material.pdf'),
      contentType: 'application/pdf',
      headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
    }),
  );
  const seeded = await request.post(`${provider}/fixtures/${author.id}/classroom`, {
    data: { studentFixtureId: learner.id, emptyWork: true, readingContrast: true, includeExplanation: true, includePdf: true, includeTurtle: true, materialLoading: true },
  });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  const room = await seeded.json();
  const slug = author.academy.slug;
  const query = { classId: room.classes[0].id };
  const screenshot = async (name: string) => {
    await expect(page.getByText(/Loading the course outline…|코스 목차를 불러오는 중…/).first()).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath(name), animations: 'disabled' });
  };
  const readable = (locator: Locator, placeholder = false) =>
    expect.poll(() => renderedContrast(locator, placeholder)).toBeGreaterThanOrEqual(4.5);

  await page.goto(routes.academyLearnCourse(slug, room.courseId, query));
  const search = page.getByRole('searchbox');
  await search.focus();
  await readable(search, true);
  await screenshot('01-course-search.png');
  await search.fill('addition');
  await readable(search);

  await page.goto(routes.academyLearnMaterial(slug, room.materialId, 'PROGRAMMING_EXERCISE', query));
  const pdf = page.getByTestId('pdf-reader');
  await expect(pdf.getByRole('button', { name: 'Fit page', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(pdf.locator('.react-pdf__Page__canvas').first()).toBeVisible({ timeout: 60_000 });
  await screenshot('02-pdf-fit-page.png');
  await page.getByRole('tab', { name: 'Problem statement' }).click();
  const statement = page.frameLocator('iframe[title="Problem"]');
  for (const text of ['Imported charcoal instruction', 'Imported gray hint', 'Imported blue emphasis', 'White on a dark highlight']) {
    await readable(statement.getByText(text, { exact: true }));
  }
  await readable(page.locator('.monaco-editor .line-numbers:not(.active-line-number)').first());
  await readable(page.locator('.monaco-editor .line-numbers.active-line-number').first());
  const terminal = page.getByTestId('terminal');
  await readable(terminal.getByText('Run your code to see output here.'));
  await screenshot('03-coding-statement.png');
  await page.getByRole('button', { name: 'Hide problem description' }).click();
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await screenshot('04-editor-expanded.png');
  await page.getByRole('button', { name: 'Show problem description' }).click();
  await page.getByTestId('open-hints').click();
  await page.getByTestId('reveal-hint').click();
  await readable(page.getByRole('dialog').getByText('Use the plus operator to add both inputs.', { exact: true }));
  await screenshot('16-revealed-hint.png');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Run', exact: true }).click({ timeout: 60_000 });
  await readable(terminal.getByText('5', { exact: true }).first());
  await readable(terminal.getByText(/ValueError: Check the inputs/).first());
  await screenshot('17-terminal-error.png');

  await page.goto(routes.academyLearnMaterial(slug, room.writtenMaterialId, 'WRITTEN_RESPONSE', query));
  const answer = page.getByRole('textbox').first();
  await readable(answer, true);
  await screenshot('05-written-response.png');
  await answer.focus();
  await readable(answer, true);
  await answer.fill('My program prints the sum.');
  await readable(answer);
  await screenshot('06-written-response-focused.png');
  await page.goto(routes.academyLearnMaterial(slug, room.shortMaterialId, 'WRITTEN_RESPONSE', query));
  await readable(answer, true);
  await screenshot('07-short-answer.png');

  await page.goto(routes.academyLearnMaterial(slug, room.explanationMaterialId, 'EXPLANATION', query));
  const lesson = page.frameLocator('iframe').first();
  const charcoal = lesson.getByText('Imported charcoal instruction', { exact: true });
  for (const text of [
    'Readable link', 'Inherited emphasis', 'Charcoal on a light highlight',
    'Translucent text on a translucent fill', 'Text over a gradient', 'Text in a table',
    'Practice · Add two numbers', 'Mission · Print the result',
  ]) {
    await readable(lesson.getByText(text, { exact: true }));
  }
  const link = lesson.getByRole('link', { name: 'Readable link' });
  await expect(link).toHaveCSS('color', 'rgb(146, 188, 255)');
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
  await expect(lesson.getByText('Charcoal on a light highlight')).toHaveCSS('color', 'rgb(51, 51, 51)');
  await expect(lesson.getByText('Text over a gradient')).toHaveCSS('background-color', 'rgb(23, 28, 38)');
  await readable(lesson.locator('.cove-code-numbers'));
  await screenshot('08-explanation-callouts.png');

  await setCookie('cove-theme', 'light');
  await page.reload();
  await expect(charcoal).toHaveCSS('color', 'rgb(51, 51, 51)');
  await screenshot('09-explanation-light.png');
  await setCookie('cove-theme', 'dark');
  await page.reload();
  await readable(charcoal);

  await page.goto(routes.academyLearnMaterial(slug, room.quizMaterialId, 'MULTIPLE_CHOICE', query));
  await page.getByRole('radio').first().check();
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  await readable(submit);
  await screenshot('10-quiz-selected.png');
  await page.getByRole('radio').last().check();
  await submit.click();
  await readable(page.getByRole('status').filter({ hasText: 'Incorrect · 0 / 100' }).first());
  await screenshot('13-quiz-feedback.png');
  await page.getByRole('radio', { name: /\+/ }).first().check();
  await submit.click();
  await readable(page.getByTestId('short-answer-explanation').getByText('The plus operator adds two values.', { exact: true }));

  await page.goto(routes.academyLearnMaterial(slug, room.turtleMaterialId, 'TURTLE_EXERCISE', query));
  await expect(page.getByText('Draw a red square', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await screenshot('11-turtle.png');

  await page.goto(routes.academyLearnMaterial(slug, room.videoMaterialId, 'VIDEO_LESSON', query), { waitUntil: 'domcontentloaded' });
  const videoControls = page.getByRole('group', { name: 'Video controls' });
  await expect(videoControls.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await readable(videoControls.getByRole('button', { name: 'Playback speed' }));
  await screenshot('14-video-controls.png');

  await setCookie('i18next', 'ko');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(routes.academyLearnMaterial(slug, room.writtenMaterialId, 'WRITTEN_RESPONSE', query));
  await page.getByRole('button', { name: '코스 목차 닫기' }).click();
  await expect(answer).toHaveAttribute('placeholder', /[가-힣]/);
  await readable(answer, true);
  await answer.scrollIntoViewIfNeeded();
  await screenshot('12-korean-mobile-answer.png');

  await setCookie('i18next', 'en');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(routes.academyLearnTest(slug, room.contrastTestId, query));
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Start test' }).click();
  const examAnswer = page.getByPlaceholder('Please fill in the answer.');
  await readable(examAnswer, true);
  await readable(page.frameLocator('iframe').first().getByText('Explain what the plus operator does.'));
  await screenshot('15-exam-short-answer.png');
});

test('PDF lessons open in Fit page', async ({ page, browser, request }) => {
  const author = await fixture(request, 'lab_head');
  const learner = await fixture(request, 'student', author.id);
  await enter(page, author);
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3309',
    viewport: { width: 1440, height: 700 },
  });
  try {
    await context.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**', (route) =>
      route.fulfill({
        path: resolve('e2e/fixtures/lecture-material.pdf'),
        contentType: 'application/pdf',
        headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' },
      }),
    );
    const student = await context.newPage();
    await enter(student, learner);
    const seeded = await request.post(`${provider}/fixtures/${author.id}/classroom`, {
      data: { studentFixtureId: learner.id, emptyWork: true, includePdf: true },
    });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    const room = await seeded.json();
    await student.goto(routes.academyLearnMaterial(author.academy.slug, room.pdfMaterialId, 'PDF_DOCUMENT', {
      classId: room.classes[0].id,
    }));

    const reader = student.getByTestId('pdf-reader');
    const fitPage = reader.getByRole('button', { name: 'Fit page', exact: true });
    const canvas = reader.locator('.react-pdf__Page__canvas');
    const expectPageFits = async () => {
      await expect(canvas).toBeVisible({ timeout: 60_000 });
      await expect.poll(() => canvas.evaluate((element) => {
        const page = element.getBoundingClientRect();
        const viewport = element.closest('.react-pdf__Document')!.parentElement!.getBoundingClientRect();
        return page.left >= viewport.left && page.right <= viewport.right &&
          page.top >= viewport.top && page.bottom <= viewport.bottom;
      })).toBe(true);
    };

    await expect(fitPage).toHaveAttribute('aria-pressed', 'true');
    await expect(student.getByRole('complementary', { name: 'Course', exact: true })).toBeVisible();
    await expectPageFits();
    await student.getByRole('button', { name: 'Close the course outline' }).click();

    await student.setViewportSize({ width: 390, height: 844 });
    await expectPageFits();
    await reader.getByRole('button', { name: 'Fit width', exact: true }).click();
    await expect(fitPage).toHaveAttribute('aria-pressed', 'false');
    await student.reload();
    await expect(fitPage).toHaveAttribute('aria-pressed', 'true');
    await expectPageFits();
  } finally {
    await context.close();
  }
});

test('PDF programming, mixed materials and recovery on localhost',async({page,browser,request},testInfo)=>{
  const shots=resolve('docs/research/assets/2026-11-17-material-loading-localhost',testInfo.project.name);
  await mkdir(shots,{recursive:true});
  console.info('MATERIAL_BROWSER',testInfo.project.name,'signing in');
  const author=await fixture(request,'lab_head'),learner=await fixture(request,'student',author.id),tutor=await fixture(request,'tutor',author.id);
  await enter(page,author);
  const context=await browser.newContext({baseURL:'http://127.0.0.1:3309',viewport:{width:1440,height:1000}});
  await context.route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**',route=>route.fulfill({path:resolve('e2e/fixtures/lecture-material.pdf'),contentType:'application/pdf',headers:{'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin'}}));
  const student=await context.newPage(); await enter(student,learner);
  const teacherContext=await browser.newContext({baseURL:'http://127.0.0.1:3309'}),teacher=await teacherContext.newPage(); await enter(teacher,tutor);
  const seeded=await request.post(`${provider}/fixtures/${author.id}/classroom`,{data:{studentFixtureId:learner.id,teacherFixtureId:tutor.id,emptyWork:true,includePdf:true,includeTurtle:true,includeExplanation:true,includeSecondProgramming:true,materialLoading:true}});
  expect(seeded.ok(),await seeded.text()).toBe(true);
  const room=await seeded.json(),slug=author.academy.slug,classId=room.classes[0].id;
  const material=(id:string,type:string)=>routes.academyLearnMaterial(slug,id,type as 'PROGRAMMING_EXERCISE',{classId});
  await student.goto(material(room.materialId,'PROGRAMMING_EXERCISE'));
  await expect(student.getByRole('heading',{name:'Add two numbers',exact:true})).toBeVisible();
  await expect(student.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
  await expect(student.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});
  await student.screenshot({path:resolve(shots,'01-linked-pdf-programming.png'),animations:'disabled'});
  for(const [id,type,title] of [
    [room.secondProgrammingMaterialId,'PROGRAMMING_EXERCISE','Add two numbers'],
    [room.writtenMaterialId,'WRITTEN_RESPONSE','Explain your addition'],
    [room.shortMaterialId,'WRITTEN_RESPONSE','Name the language'],
    [room.quizMaterialId,'MULTIPLE_CHOICE','Choose the operator'],
    [room.pdfMaterialId,'PDF_DOCUMENT','Lesson reference PDF'],
    [room.videoMaterialId,'VIDEO_LESSON','Lesson video'],
    [room.explanationMaterialId,'EXPLANATION','How addition works'],
    [room.turtleMaterialId,'TURTLE_EXERCISE','Draw a red square'],
  ]){
    console.info('MATERIAL_BROWSER',testInfo.project.name,type);
    await student.goto(material(id,type));
    await expect(student.getByRole('heading',{name:title,exact:true}).first()).toBeVisible();
    await expect(student.getByText('This academy is not available')).toHaveCount(0);
    await expect(student.getByRole('alert').filter({hasText:/could not be loaded|불러오지 못/})).toHaveCount(0);
    if(type==='WRITTEN_RESPONSE') await expect(student.getByRole('textbox').first()).toBeVisible();
    if(type==='PDF_DOCUMENT') await expect(student.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});
    if(type==='VIDEO_LESSON') await expect(student.locator('video')).toBeVisible();
    if(type==='TURTLE_EXERCISE') await expect(student.locator('.monaco-editor').first()).toBeVisible();
    await student.screenshot({path:resolve(shots,`material-${type}-${id===room.shortMaterialId?'short':type==='PROGRAMMING_EXERCISE'?'plain':'lesson'}.png`),animations:'disabled'});
    if(type==='MULTIPLE_CHOICE') await student.screenshot({path:resolve(shots,'02-quiz.png'),animations:'disabled'});
  }
  await student.goto(material(room.pdfMaterialId,'PDF_DOCUMENT'));
  await student.locator('footer').getByText(/^(Next|다음)$/).click();
  await expect(student.getByRole('heading',{name:'Name the language',exact:true})).toBeVisible();
  await student.locator('footer').getByText(/^(Next|다음)$/).click();
  await expect(student.getByRole('heading',{name:'Choose the operator',exact:true})).toBeVisible();
  await student.getByRole('complementary').getByRole('button',{name:/Lesson reference PDF/}).click();
  await expect(student.getByRole('heading',{name:'Lesson reference PDF',exact:true})).toBeVisible();
  // Real staff read for the same exercise, without changing the user's role.
  for(const viewer of [page,teacher]){
    await viewer.context().route('https://dlab-sso-provider.invalid/storage/v1/object/sign/**',route=>route.fulfill({path:resolve('e2e/fixtures/lecture-material.pdf'),contentType:'application/pdf',headers:{'Access-Control-Allow-Origin':'*','Cross-Origin-Resource-Policy':'cross-origin'}}));
    await viewer.goto(routes.academyLearnMaterial(slug,room.materialId,'PROGRAMMING_EXERCISE'));
    await expect(viewer.getByRole('button',{name:/View solution|정답 보기/}).first()).toBeVisible();
    await expect(viewer.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
    await expect(viewer.locator('.react-pdf__Page__canvas').first()).toBeVisible();
    if(viewer===page) await page.close();
  }
  await student.goto(material(room.materialId,'PROGRAMMING_EXERCISE'));
  await teacher.goto(routes.academyTeachStudentLive(slug,classId,room.studentMembershipId)+'?materialId='+room.materialId);
  await expect(teacher.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
  await expect(teacher.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});
  await teacher.screenshot({path:resolve(shots,'staff-monitoring.png'),animations:'disabled'});
  await teacherContext.close();
  console.info('MATERIAL_BROWSER',testInfo.project.name,'server recovery');
  // An upstream failure during the server render must reach the retry boundary.
  await request.post(provider+'/testing/failure',{data:{enabled:true,operation:'/getExerciseBootstrap',materialId:room.materialId}});
  await student.goto(material(room.materialId,'PROGRAMMING_EXERCISE'));
  await expect(student.getByRole('heading',{name:/could not be loaded|불러오지 못/})).toBeVisible();
  await student.screenshot({path:resolve(shots,'03-server-error-retry.png'),animations:'disabled'});
  await request.post(provider+'/testing/failure',{data:{enabled:false}});
  await student.getByRole('button',{name:/Try again|다시 시도/}).click();
  await expect(student.getByRole('heading',{name:'Add two numbers',exact:true})).toBeVisible();
  await expect(student.getByText('Lesson reference PDF',{exact:true}).first()).toBeVisible();
  // Unknown REST 404 is a transport fault. A named PDF denial is unavailable.
  for(const [status,body,recoverable] of [[502,{code:'INTERNAL_SERVER_ERROR'},true],[404,{},true],[404,{code:'PDF_NOT_AVAILABLE'},false]] as const){
    await context.route('**/api/documents?**',route=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)}));
    await request.post(provider+'/testing/failure',{data:{enabled:true,operation:'/documents',materialId:room.pdfMaterialId}});
    await student.goto(material(room.pdfMaterialId,'PDF_DOCUMENT'));
    await expect(student.getByRole('heading',{name:recoverable?/could not be loaded|불러오지 못/:/activity is not available|이용할 수 없/})).toBeVisible();
    await expect(student.getByRole('button',{name:/Try again|다시 시도/})).toHaveCount(recoverable?1:0);
    await context.unroute('**/api/documents?**');
    await request.post(provider+'/testing/failure',{data:{enabled:false}});
    if(recoverable){await student.getByRole('button',{name:/Try again|다시 시도/}).click();await expect(student.locator('.react-pdf__Page__canvas').first()).toBeVisible({timeout:60_000});}
    else await student.screenshot({path:resolve(shots,'04-activity-unavailable.png'),animations:'disabled'});
  }
  for(const [id,type,endpoint,title] of [
    [room.shortMaterialId,'WRITTEN_RESPONSE','manual','Name the language'],
    [room.quizMaterialId,'MULTIPLE_CHOICE','manual','Choose the operator'],
    [room.videoMaterialId,'VIDEO_LESSON','videos','Lesson video'],
    [room.explanationMaterialId,'EXPLANATION','explanations','How addition works'],
  ]){
    console.info('MATERIAL_BROWSER',testInfo.project.name,'recovery',type);
    await request.post(provider+'/testing/failure',{data:{enabled:true,operation:'/'+endpoint,materialId:id}});
    await context.route(`**/api/${endpoint}?**`,route=>route.fulfill({status:502,contentType:'text/html',body:'Local failed gateway'}));
    await student.goto(material(id,type));
    await expect(student.getByRole('heading',{name:/could not be loaded|불러오지 못/})).toBeVisible();
    await request.post(provider+'/testing/failure',{data:{enabled:false}});
    await context.unroute(`**/api/${endpoint}?**`);
    await student.getByRole('button',{name:/Try again|다시 시도/}).click();
    await expect(student.getByRole('heading',{name:title,exact:true}).first()).toBeVisible();
  }
  await student.goto(routes.academyLearnMaterial(slug,room.materialId,'PROGRAMMING_EXERCISE',{classId:'00000000-0000-4000-8000-000000000001'}));
  await expect(student.getByRole('heading',{name:/activity is not available|이용할 수 없/})).toBeVisible();
  await expect(student.getByText('This academy is not available')).toHaveCount(0);
  await context.addCookies([{name:'i18next',value:'ko',url:'http://127.0.0.1:3309'}]);
  await context.route('**/api/documents?**',route=>route.fulfill({status:502,contentType:'application/json',body:'{}'}));
  await student.goto(material(room.pdfMaterialId,'PDF_DOCUMENT'));
  await expect(student.getByRole('heading',{name:'학습 자료를 불러오지 못했습니다'})).toBeVisible();
  await student.evaluate(()=>document.documentElement.classList.add('dark'));
  await student.screenshot({path:resolve(shots,'05-korean-dark-recovery.png'),animations:'disabled'});
  await context.unroute('**/api/documents?**');
  await context.close();
});
