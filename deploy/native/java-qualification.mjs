// Exercise the same private service socket and runtime identities used by workers.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const [artifact, configPath] = process.argv.slice(2);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const { NsJailBackend, NativeExecutionClient, NativeExecutionService } = await import(artifact + '/worker/node_modules/@cove/grading-runtime/dist/index.js');
const backend = new NsJailBackend({ ...config, standbyPerSlot: 0 });
// Qualification runs serially. Sample only its own temporary case groups.
async function measure(label, work) {
  let bytes = 0, tasks = 0;
  const timer = setInterval(() => {
    for (const name of readdirSync(config.cgroupRoot).filter(n => n.startsWith('case-'))) {
      const group = config.cgroupRoot + '/' + name;
      try {
        bytes = Math.max(bytes, Number(readFileSync(group + '/memory.peak', 'utf8')));
        tasks = Math.max(tasks, Number(readFileSync(group + '/pids.current', 'utf8')));
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENODEV') throw error;
      }
    }
  }, 5);
  try {
    const result = await work();
    assert.ok(bytes > 0 && tasks > 0 && tasks <= 32);
    console.log('      ' + label, 'peak', (bytes/1048576).toFixed(1), 'MiB  /  sampled tasks', tasks);
    return result;
  } finally {
    clearInterval(timer);
  }
}
const signal = new AbortController().signal;
const service = new NativeExecutionService({ ...config, backend });
const [client, gcc, python] = [config.manifest.java, config.manifest.gcc, config.manifest.descriptor]
  .map(descriptor => new NativeExecutionClient({ socketPath: config.socketPath, descriptor, lane: 'official' }));
const build = (src) => client.compile({ language: 'JAVA', leaseMs: 60000,
  ...(typeof src === 'string' ? { code: src } : src) });
const run = (built, stdin, extra = {}, abort = signal) => client.run({ code: "", signal: abort,
  artifact: built.artifact, lease: built.lease, memoryLimitMb: 256, timeLimitMs: 2000,
  outputLimitBytes: 4096, stdin, ...extra
});
const main = body => 'public class Main { public static void main(String[] args) throws Exception { ' + body + ' } }';
const sum = main('java.util.Scanner s = new java.util.Scanner(System.in); System.out.println(s.nextInt()+s.nextInt());');
try {
  await service.listen();
  assert.ok((await client.health()).ready, backend.javaFailure);
  assert.ok((await gcc.health()).ready, backend.gccFailure);
  assert.ok((await python.health()).ready);
  const id = client.version;
  console.log('Cove Java  /  Phase 2  /  Linux', process.arch, ' /  NsJail + cgroup v2');
  console.log(readFileSync(artifact + '/java/version','utf8').split('\n')[0], ' /  target Java 8');
  console.log('Build', id);
  console.log('PASS  Java, Python, C and C++ readiness probes over service socket');
  const compiled = await measure('Compiler', () => build(sum));
  assert.equal(compiled.status, 'COMPILED', compiled.diagnostics);
  console.log('PASS  Compiled Main.java', Math.round(compiled.compileMs), 'ms');
  const expectOutput = async (built, input, expected, options) => {
    const r = await run(built, input, options);
    assert.equal(r.outcome, 'PASSED', JSON.stringify(r));
    assert.equal(r.stdout, expected);
    assert.equal(r.stderr, '');
    return r;
  };
  const first = await measure('Execution', () => expectOutput(compiled, '3 4\n', '7\n'));
  await expectOutput(compiled, '6 7\n', '13\n');
  console.log('PASS  Scanner    3 + 4 = 7   /   6 + 7 = 13    JVM case', Math.round(first.runtimeMs), 'ms');
  const cached = await build(sum);
  assert.equal(cached.cached, true);
  assert.equal(cached.artifact, compiled.artifact);
  assert.notEqual(cached.lease, compiled.lease);
  await gcc.release(compiled.lease);
  await expectOutput(compiled, '2 3\n', '5\n');
  await assert.rejects(gcc.run({code:'', artifact:compiled.artifact, lease:compiled.lease, stdin:'', memoryLimitMb:256, timeLimitMs:1000}), /INVALID_REQUEST/);
  console.log('PASS  GCC cannot run or release Java artifacts');
  await client.release(compiled.lease);
  await assert.rejects(run(compiled, ''), /INVALID_REQUEST/);
  console.log('PASS  Cache hit, fresh lease, rejected released lease');

  const project = {
    files: [
      {path:'Main.java', content:main('System.out.println(Calc.add(19, 23));')},
      {path:'Calc.java', content:'class Calc { static int add(int a,int b) { return a+b; } }'},
    ],
    sources:['Main.java', 'Calc.java'],
  };
  const multi = await build(project);
  assert.equal(multi.status, 'COMPILED', multi.diagnostics);
  await expectOutput(multi, '', '42\n');
  const excluded = await build({...project, sources:['Main.java']});
  assert.equal(excluded.status,'COMPILE_ERROR');
  assert.match(excluded.diagnostics,/Calc/);
  console.log('PASS  Main.java + Calc.java = 42    Excluded helper stays excluded');
  const invalid = await build(main('System.out.println(1)'));
  assert.equal(invalid.status, 'COMPILE_ERROR');
  assert.match(invalid.diagnostics,/Main.java:1:\d+: error/);
  const newer = await build(main('System.out.println("a".repeat(2));'));
  assert.equal(newer.status, 'COMPILE_ERROR');
  assert.match(newer.diagnostics,/repeat/);
  console.log('PASS  Source diagnostics and Java 8 API restriction');
  const prompt = await build(main('System.out.print("Name? "); System.out.flush(); System.out.println("안녕 " + new java.io.BufferedReader(new java.io.InputStreamReader(System.in)).readLine());'));
  assert.equal(prompt.status,'COMPILED',prompt.diagnostics);
  const held = await expectOutput(prompt,'','Name? ',{holdStdin:true});
  assert.equal(held.awaitingInput,true);
  await expectOutput(prompt,'Cove\n','Name? 안녕 Cove\n',{holdStdin:true});
  assert.equal((await expectOutput(cached,'2\n','',{holdStdin:true})).awaitingInput,true);
  console.log('PASS  Interactive input, prompts, BufferedReader and UTF-8');
  const loop = await build(main('while(true) {}'));
  assert.equal(loop.status,'COMPILED',loop.diagnostics);
  assert.equal((await run(loop,'',{timeLimitMs:300})).outcome,'TIME_LIMIT');
  await assert.rejects(run(loop,'',{},AbortSignal.timeout(200)), /cancelled/);
  await expectOutput(cached,'-2 3\n','1\n');
  console.log('PASS  Timeout, cancellation and successful recovery');
  const error = await run(cached,'bad input\n');
  assert.equal(error.outcome,'RUNTIME_ERROR');
  assert.match(error.stderr,/InputMismatchException/);
  console.log('PASS  Uncaught Java exception reported as runtime error');
  const sandbox = await build(main(`
    if (new java.io.File("/etc/passwd").exists() || System.getenv("DATABASE_URL") != null)
      throw new AssertionError();
    try { new java.net.Socket("127.0.0.1", 80); throw new AssertionError(); }
    catch (java.io.IOException expected) { System.out.println("isolated"); }
  `));
  assert.equal(sandbox.status,'COMPILED',sandbox.diagnostics);
  await expectOutput(sandbox,'','isolated\n');
  console.log('PASS  Filesystem, environment and network isolation smoke test');
  backend.withdrawJava("simulated Java outage");
  assert.equal((await client.health()).ready, false);
  assert.ok((await gcc.health()).ready && (await python.health()).ready);
  console.log('PASS  Java outage leaves Python and GCC ready');
} finally {
  await Promise.all([client.dispose(), gcc.dispose(), python.dispose()]);
  await service.close();
}
assert.deepEqual(readdirSync(config.gcc.stagingPath),[]);
assert.deepEqual(readdirSync(config.gcc.artifactPath),[]);
assert.deepEqual(readdirSync(config.cgroupRoot).filter(n=>n.startsWith('case-')),[]);
console.log('PASS  No remaining case cgroups, staging files or artifacts');
