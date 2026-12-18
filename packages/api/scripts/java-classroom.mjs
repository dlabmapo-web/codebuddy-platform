// Run only with the disposable test-c-cpp-local.sh --playground environment.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
const root = JSON.parse(readFileSync('test-results/c-cpp-local/playground.json', 'utf8')).logDirectory;
const { ids, auth, sources } = JSON.parse(readFileSync(resolve(root, 'browser.json'), 'utf8'));
const origin = 'http://127.0.0.1:4317/api/';
const mixed = process.argv.includes('--mixed');
const cases = Number(process.argv.find(arg => arg.startsWith('--cases='))?.slice(8) ?? 10);
assert.ok([1,5,10,20].includes(cases));
const javaKey = cases === 10 ? 'JAVA_LOAD' : 'JAVA_LOAD_' + cases;
async function attempt(i, salt) {
  const language = mixed ? ['JAVA_LOAD', 'C', 'CPP', 'PYTHON'][i % 4] : 'JAVA_LOAD';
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
  const {submissionId, totalCount} = await rpc('submit', { classId: ids.class, materialId: ids[language === 'JAVA_LOAD' ? javaKey : language], requestId: randomUUID(), code });
  assert.equal(totalCount, language === 'JAVA_LOAD' ? cases : 2);
  const stream = await fetch(origin + 'submissions/' + submissionId + '/stream?academyId=' + ids.academy, { headers, signal, redirect: 'error' });
  assert.ok(stream.ok, 'stream HTTP ' + stream.status);
  await stream.text();
  const result = await rpc('getSubmission', { submissionId });
  assert.equal(result.score, 100, 'unexpected verdict ' + result.status);
  return Math.round(performance.now() - start);
}
for (const n of process.argv.slice(2).filter(arg => arg !== '--mixed' && !arg.startsWith('--cases=')).map(Number)) {
  assert.ok([1,10,20,30,50].includes(n));
  const salt = randomUUID();
  for (const source of ['unique','repeat']) {
    const results = await Promise.allSettled(Array.from({length:n}, (_, i) => attempt(i, salt)));
    const times = results.filter(r => r.status === 'fulfilled').map(r => r.value).sort((a,b) => a-b);
    const errors = results.filter(r => r.status === 'rejected').map(r => r.reason.message);
    console.log(JSON.stringify({n, mixed, cases, source, passed:times.length, p50:times[Math.ceil(n*.5)-1], p95:times[Math.ceil(n*.95)-1], max:times.at(-1), errors}));
    if (errors.length) process.exit(1);
  }
}
