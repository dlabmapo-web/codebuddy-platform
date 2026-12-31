// The production grading service and comparator, with a capture sink instead
// of database writes. The application gate separately compares saved grades.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

const [artifact, configPath] = process.argv.slice(2);
const { manifest, socketPath } = JSON.parse(await readFile(configPath, 'utf8'));
assert.deepEqual(manifest.eligibility, [], 'only an unqualified fixture can run the replay');
const load = path => import(pathToFileURL(artifact + '/worker/' + path));
await load('node_modules/reflect-metadata/Reflect.js');
const { NativeExecutionClient } = await load('node_modules/@cove/grading-runtime/dist/index.js');
const judge = name => load('dist/src/judge/' + name + '.js');
const { GradingService } = await judge('grading.service');
const { gradingSnapshotFor } = await judge('grading-profile');
const { measuredNativeClient } = await judge('native-telemetry');
const { ExecutionTelemetry } = await judge('execution-telemetry');
const { ComparatorPool } = await judge('comparator-pool');

const sources = {
    PYTHON: 'print(input())',
    C: '#include <stdio.h>\nint main(void) {char s[64]; if (fgets(s,64,stdin)) printf("%s",s); return 0;}',
    CPP: '#include <iostream>\n#include <string>\nint main(){std::string s; std::getline(std::cin,s); std::cout << s << std::endl;}',
    JAVA: 'public class Main {public static void main(String[] a) throws Exception {System.out.println(new java.io.BufferedReader(new java.io.InputStreamReader(System.in,"UTF-8")).readLine());}}',
};
const comparisons = Object.entries({
    STDOUT: ['학생42', '학생7'], STDOUT_MATCH: ['생4', '답'], STDOUT_NOMATCH: ['답', '42'],
    STDOUT_REGEX: ['^학생[0-9]+$', '^[a-z]+$'], STDOUT_REGEX_NOMATCH: ['^42', '생[0-9]'],
}).flatMap(([comparator, patterns]) => patterns.map((expectedOutput, i) => ({
    input: '학생42\n', comparator, expectedOutput, expected: i ? 'WRONG_OUTPUT' : 'PASSED',
})));

const comparator = new ComparatorPool(1);
async function replay(language, code, cases, continuationPolicy, score) {
    const descriptor = { PYTHON: manifest.descriptor, JAVA: manifest.java, C: manifest.gcc, CPP: manifest.gcc }[language];
    assert.ok(descriptor, language + ' descriptor missing');
    const exercise = {
        language, timeLimitMs: 2000, memoryLimitMb: 256, gradingMode: 'ELICE_STDIO',
        gradingSemanticVersion: 'elice-v1', inputPromptPolicy: 'INCLUDE', totalTimeLimitMs: 60000,
        exitStatusPolicy: 'FAIL_ON_RUNTIME_ERROR', continuationPolicy, comparatorTimeLimitMs: 200,
        materialMaximumHundredths: 10000, materialScorePolicy: 'PROPORTIONAL',
        testCases: cases.map(({ input, expectedOutput, comparator, timeLimitMsOverride = null }, i) => ({
            input, expectedOutput, comparator, visibility: i ? 'HIDDEN' : 'SAMPLE',
            weight: 10, timeLimitMsOverride, softTimeLimitMs: null, softPenalty: null, label: null,
        })),
    };
    const snapshot = gradingSnapshotFor(exercise, { descriptor, engineVersion: descriptor.comparator.version });
    const work = { id: randomUUID(), language, code, timeLimitMs: exercise.timeLimitMs,
        memoryLimitMb: exercise.memoryLimitMb, ...snapshot.submission, gradingCases: snapshot.cases };
    const fingerprint = createHash('sha256').update(JSON.stringify({ code, exercise })).digest('hex');
    const grades = [];
    for (const sessions of [false, true]) {
        const client = new NativeExecutionClient({ socketPath, descriptor, lane: 'official' });
        const engine = measuredNativeClient(client, new ExecutionTelemetry(), { sessions });
        let opens = 0;
        if (engine.openSession) {
            const open = engine.openSession;
            engine.openSession = async request => {
                const session = await open(request);
                opens++;
                return session;
            };
        }
        try {
            const grader = new GradingService(undefined, engine, undefined, comparator);
            await grader.execute(structuredClone(work), async () => {}, Date.now(), {
                fail: async reason => assert.fail(language + ': ' + reason),
                complete: async ({ status, score, passedCount }, rows, weighted, compileFailure) => {
                    assert.equal(compileFailure, undefined, compileFailure?.diagnostics);
                    const outcomes = rows.map(({ position, outcome, awardedWeight }) => ({ position, outcome, awardedWeight }));
                    grades.push({ status, score, passedCount, ...weighted, outcomes });
                },
            });
            assert.equal(opens, Number(sessions && language !== 'JAVA'), language + ' session count');
            const grade = grades.at(-1);
            assert.deepEqual(grade.outcomes.map(c => c.outcome), cases.map(c => c.expected), language);
            assert.equal(grade.score, score);
            assert.equal(grade.appliedScoreHundredths, score * 100);
            console.log(JSON.stringify({ language, continuationPolicy, fingerprint, sessions, opens, grade }));
        } finally { await client.dispose(); }
    }
    assert.equal(grades.length, 2);
    assert.deepEqual(grades[0], grades[1], language + ' grade drift');
}
try {
    await comparator.warmUp();
    for (const [language, code] of Object.entries(sources))
        await replay(language, code, comparisons, 'CONTINUE_WITHIN_BUDGET', 50);
    for (const stop of [true, false]) {
        const code = 's = input()\nif s == "wait":\n    import time\n    time.sleep(3)\nprint(s)';
        const tests = ['first', 'wait', 'third', 'last'].map((value, i) => ({
            comparator: 'STDOUT', input: value + '\n', expectedOutput: value,
            timeLimitMsOverride: i === 1 ? 200 : null,
            expected: i === 1 ? 'TIME_LIMIT' : stop && i > 1 ? 'SKIPPED' : 'PASSED',
        }));
        await replay('PYTHON', code, tests, stop ? 'LEGACY_STOP_ON_RESOURCE' : 'CONTINUE_WITHIN_BUDGET', stop ? 25 : 75);
    }
    console.log(JSON.stringify({ gate: 'grade-parity', status: 'PASS', pairs: 6 }));
} finally { await comparator.dispose(); }
