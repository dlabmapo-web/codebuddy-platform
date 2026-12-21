// Preserve the global Python/C/C++ scope. Never infer an organization-wide
// Java grant from a missing academy ID. The manifest schema validates UUIDs.
export function pilotEligibility(base, { JAVA_ALL_ACADEMIES_ENABLED: all, JAVA_PILOT_ORGANIZATION_ID: organizationId, JAVA_PILOT_ACADEMY_ID: academyId }) {
  const global = all === 'true';
  if (!global && !organizationId && !academyId) return base;
  if (Boolean(organizationId) !== Boolean(academyId) || base.some(entry => entry.languages?.includes('JAVA'))) {
    throw Error('Java needs paired pilot IDs and no other Java scope');
  }
  return [...base, {
    ...(global ? {} : { organizationId, academyId }), contexts: ['live', 'preview'],
    kinds: ['official', 'staff-practice', 'sample', 'regrade', 'run'],
    maxCaseTimeLimitMs: 60000, languages: ['JAVA'],
  }];
}
