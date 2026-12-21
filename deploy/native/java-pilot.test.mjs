import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotEligibility } from './java-pilot.mjs';

const base = [{ languages: ['PYTHON', 'C', 'CPP'] }];
const org = { JAVA_PILOT_ORGANIZATION_ID: '10000000-0000-4000-8000-000000000001' };
const academy = { JAVA_PILOT_ACADEMY_ID: '20000000-0000-4000-8000-000000000002' };
const pair = { ...org, ...academy };

test('a disabled pilot preserves the original runtime scopes', () => {
  assert.deepEqual(pilotEligibility(base, {}), base);
  assert.deepEqual(pilotEligibility(base, { JAVA_PILOT_ACADEMY_ID: '', JAVA_PILOT_ORGANIZATION_ID: '' }), base);
});
test('a pilot requires both IDs and cannot coexist with an unscoped Java grant', () => {
  for (const partial of [org, academy]) assert.throws(() => pilotEligibility(base, partial));
  assert.throws(() => pilotEligibility([...base, { languages: ['JAVA'] }], pair));
});
test('a pilot adds exactly one scoped Java entry for all exercise actions', () => {
  assert.deepEqual(pilotEligibility(base, pair), [...base, {
    organizationId: org.JAVA_PILOT_ORGANIZATION_ID, academyId: academy.JAVA_PILOT_ACADEMY_ID,
    languages: ['JAVA'], contexts: ['live', 'preview'], maxCaseTimeLimitMs: 60000,
    kinds: ['official', 'staff-practice', 'sample', 'regrade', 'run'],
  }]);
});

test('only explicit global enablement replaces the pilot across all academies', () => {
  for (const config of [{}, pair]) {
    const enabled = pilotEligibility(base, { ...config, JAVA_ALL_ACADEMIES_ENABLED: 'true' });
    assert.deepEqual(enabled, [...base, {
      languages: ['JAVA'], contexts: ['live', 'preview'], maxCaseTimeLimitMs: 60000,
      kinds: ['official', 'staff-practice', 'sample', 'regrade', 'run'],
    }]);
    for (const flag of ['false', '', '*', 'TRUE']) {
      assert.deepEqual(pilotEligibility(base, { ...config, JAVA_ALL_ACADEMIES_ENABLED: flag }), pilotEligibility(base, config));
    }
  }
});
