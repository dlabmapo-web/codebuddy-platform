// Run only with the disposable test-c-cpp-local.sh --playground environment.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
const root = JSON.parse(readFileSync('test-results/c-cpp-local/playground.json', 'utf8')).logDirectory;
const { ids, auth, sources } = JSON.parse(readFileSync(resolve(root, 'browser.json'), 'utf8'));
const origin = 'http://127.0.0.1:4317/api/';
const args = process.argv.slice(2);
for (const flag of args.filter(a => a.startsWith('--'))) {
  assert.match(flag, /^--(day|mixed|legacy|practice|cases=\d+|minutes=\d+)$/);
}
const mixed = process.argv.includes('--mixed');
const legacy = process.argv.includes('--legacy');
const practice = process.argv.includes('--practice');
assert.ok([legacy, mixed, practice].filter(Boolean).length <= 1);
const cases = Number(process.argv.find(arg => arg.startsWith('--cases='))?.slice(8) ?? 10);
assert.ok([1,5,10,20].includes(cases));
const javaKey = cases === 10 ? 'JAVA_LOAD' : 'JAVA_LOAD_' + cases;
async function attempt(i, salt, operation) {
  const language = legacy ? ['PYTHON','C','CPP'][i % 3] : mixed ? ['JAVA_LOAD', 'C', 'CPP', 'PYTHON'][i % 4] : 'JAVA_LOAD';
  const cookie = auth['peer' + i].cookies.find(c => c.name === 'sb-127-auth-token');
  const headers = { authorization: 'Bearer ' + JSON.parse(Buffer.from(cookie.value.slice(7), 'base64url')).access_token, 'content-type': 'application/json' };
  const signal = AbortSignal.timeout(150000);
  const rpc = async (method, input) => {
    const response = await fetch(origin + 'rpc/learn/' + method, { method: 'POST', headers, signal, redirect: 'error', body: JSON.stringify({ json: { academyId: ids.academy, ...input } }) });
    assert.ok(response.ok, method + ' HTTP ' + response.status);
    return (await response.json()).json;
  };
  const code = language !== 'JAVA_LOAD' ? sources[language] + (language === 'PYTHON' ? '#' : '//') + salt + i : 'public class Main { public static void main(String[] args) { System.out.println(new java.util.Scanner(System.in).nextInt() + 1); } } // ' + salt + i;
  const start = performance.now();
  if (practice) {
    const run = operation === 'run';
    const input = {classId: ids.class, materialId: ids[javaKey], code, workspaceRevision: 1, clientRequestId: randomUUID()};
    let check = await rpc(run ? 'startRunCheck' : 'startSampleCheck', {
      ...input, ...(run ? {stdin: '41\n', endOfInput:true} : {position:1}),
    });
    while (['QUEUED','RUNNING','STOPPING'].includes(check.status)) {
      check = await rpc('getSampleCheck', {checkId:check.checkId, waitWhile:check.status});
    }
    assert.equal(check.status, 'COMPLETED');
    assert.equal(check.result.outcome, 'PASSED');
    assert.ok(check.result.stdout.trim() === (run ? '42' : '1'), 'Unexpected practice output');
    return Math.round(performance.now() - start);
  }
  const {submissionId, totalCount} = await rpc('submit', { classId: ids.class, materialId: ids[language === 'JAVA_LOAD' ? javaKey : language], requestId: randomUUID(), code });
  assert.equal(totalCount, language === 'JAVA_LOAD' ? cases : 2);
  const stream = await fetch(origin + 'submissions/' + submissionId + '/stream?academyId=' + ids.academy, { headers, signal, redirect: 'error' });
  assert.ok(stream.ok, 'stream HTTP ' + stream.status);
  await stream.text();
  const result = await rpc('getSubmission', { submissionId });
  assert.equal(result.score, 100, 'unexpected verdict ' + result.status);
  return Math.round(performance.now() - start);
}
// A day uses distinct identities, with each class submitting in one burst.
// Fixed start times preserve idle gaps and fail if a class cannot drain.
const day = process.argv.includes('--day');
const windowMinutes = Number(process.argv.find(arg => arg.startsWith('--minutes='))?.slice(10) ?? 0);
assert.ok(Number.isFinite(windowMinutes) && windowMinutes >= 0 && windowMinutes <= 45);
const requested = args.filter(arg => !arg.startsWith('--')).map(Number);
assert.ok(day ? requested.length === 0 : !args.some(arg => arg.startsWith('--minutes=')), 'Use --day with --minutes and without class sizes');
const sizes = day ? [30, 50, 30, 50, 30, 50, 30, 50] : requested;
const practiceSteps = sizes.reduce((sum, n) => sum + 2 * n, 0);
assert.ok(sizes.length && sizes.every(n => [1,10,20,30,50].includes(n)), 'Supply one or more supported class sizes');
if (day) assert.ok(auth['peer' + (practiceSteps / 2 - 1)], 'Start the isolated playground with COVE_CLASSROOM_DAY=1');
const started = performance.now();
let offset = 0;
for (const [index, n] of sizes.entries()) {
  if (windowMinutes && day && !practice) {
    const until = started + index * windowMinutes * 60000 / (sizes.length - 1) - performance.now();
    assert.ok(until > -1000, 'Previous class overran its slot');
    if (until > 0) await delay(until);
  }
  const salt = randomUUID();
  for (const source of (practice ? ['run','test'] : ['unique','repeat'])) {
    const results = await Promise.allSettled(Array.from({length:n}, async (_, i) => {
      // Stagger typing and testing while keeping official Submit synchronized.
      if (practice && day && windowMinutes) {
        // Spread practice over the full session, even between Submit waves.
        const step = (offset * 2) + (source === 'test' ? n : 0) + i;
        const due = started + step * windowMinutes * 60000 / (practiceSteps - 1);
        await delay(Math.max(0, due - performance.now()));
      } else if (practice) await delay(i * 400);
      return attempt(offset + i, salt, source);
    }));
    const times = results.filter(r => r.status === 'fulfilled').map(r => r.value).sort((a,b) => a-b);
    const errors = results.filter(r => r.status === 'rejected').map(r => r.reason.message);
    console.log(JSON.stringify({group:index+1, elapsedMs:Math.round(performance.now()-started), n, mixed, legacy, cases:legacy ? 2 : cases, source, passed:times.length, p50:times[Math.ceil(n*.5)-1], p95:times[Math.ceil(n*.95)-1], max:times.at(-1), errors}));
    if (errors.length) process.exit(1);
  }
  if (day) offset += n;
}
