// Preserve the global Python/C/C++ scope. Never infer an organization-wide
// Java grant from a missing academy ID. The manifest schema validates UUIDs.
export function pilotEligibility(base, { JAVA_PILOT_ORGANIZATION_ID: organizationId, JAVA_PILOT_ACADEMY_ID: academyId }) {
  if (!organizationId && !academyId) return base;
  if (!organizationId || !academyId || base.some(entry => entry.languages?.includes('JAVA'))) {
    throw Error('Java pilot needs one organization and academy pair and no other Java scope');
  }
  return [...base, {
    organizationId, academyId, contexts: ['live', 'preview'],
    kinds: ['official', 'staff-practice', 'sample', 'regrade', 'run'],
    maxCaseTimeLimitMs: 60000, languages: ['JAVA'],
  }];
}
