// Exercise the deployed exam API inside the disposable local playground.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const root = JSON.parse(readFileSync('test-results/c-cpp-local/playground.json', 'utf8')).logDirectory;
const { ids, auth } = JSON.parse(readFileSync(resolve(root, 'browser.json'), 'utf8'));
const count = Number(process.argv[2] ?? 30);
assert.ok([1,30,50].includes(count));
const base = { classId: ids.class, lectureId: ids.javaExam };
const rpc = async (role, method, input) => {
  const cookie = auth[role].cookies.find(c => c.name === 'sb-127-auth-token');
  const token = JSON.parse(Buffer.from(cookie.value.slice(7), 'base64url')).access_token;
  const response = await fetch('http://127.0.0.1:4317/api/rpc/exam/' + method, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ json: { academyId: ids.academy, ...input } }),
  });
  const body = await response.json();
  assert.ok(response.ok, method + ' HTTP ' + response.status + ' ' + body.json?.code);
  return body.json;
};
const attempts = await Promise.all(Array.from({length:count}, async (_, i) => {
  const role = count === 1 ? 'student' : 'peer' + i;
  const {attemptId} = await rpc(role, 'start', {...base, consent:true, clockDriftMs:0});
  const item = await rpc(role, 'item', {attemptId, materialId:ids.javaExamItem});
  assert.equal(item.language, 'JAVA');
  return {role, attemptId, code:item.starterCode + '\n// ' + randomUUID()};
}));
assert.equal(new Set(attempts.map(a => a.attemptId)).size, count);
const rows = async () => {
  const results = await rpc('teacher', 'results', base);
  const ids = new Set(attempts.map(a => a.attemptId));
  return results.students.filter(r => ids.has(r.attemptId));
};
assert.equal((await rows()).filter(r => r.status === 'IN_PROGRESS').length, count);
const start = performance.now();
await Promise.all(attempts.map(async ({role,attemptId,code}) => {
  await rpc(role, 'submit', {attemptId, materialId:ids.javaExamItem, requestKey:randomUUID(), answer:{kind:'code', code}});
  const shell = await rpc(role, 'end', {attemptId});
  assert.equal(shell.open, false);
}));
for (let i = 0; i <= 8; i++) {
  const students = await rows();
  const passed = students.filter(r => r.status === 'ENDED' && r.earnedHundredths === 10000 && r.cells[0].submissionCount === 1).length;
  console.log(JSON.stringify({count, passed, observedMs: Math.round(performance.now()-start)}));
  if (passed === count) break;
  assert.ok(i < 8, 'Missing or incorrect exam grades');
  await delay(15000);
}
