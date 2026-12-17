import { expect, it, vi } from 'vitest';

import { resolveAcademyRoute } from '@/lib/academy-route';

import { lessonMetadata } from './lesson-metadata';

vi.mock('@/lib/academy-route', () => ({ resolveAcademyRoute: vi.fn() }));

const params = Promise.resolve({ academySlug: 'test' });
const identity = { academyId: 'academy', academySlug: 'test', via: 'membership' } as const;
const metadata = (query: Record<string, string> = {}) =>
  lessonMetadata({ params, searchParams: Promise.resolve(query) });

it('clears only the inherited Google opt-out for a student reading a lesson', async () => {
  vi.mocked(resolveAcademyRoute).mockResolvedValue({ ...identity, roles: ['STUDENT'], role: 'STUDENT' });
  expect(await metadata({ classId: 'class' })).toEqual({ other: { google: [] } });
  expect(await metadata({ preview: 'true' })).toEqual({});
  expect(await metadata({ submission: 'past-attempt' })).toEqual({});
});

it('leaves staff readers and missing memberships protected', async () => {
  vi.mocked(resolveAcademyRoute).mockResolvedValueOnce({ ...identity, roles: ['MANAGER'], role: 'MANAGER' })
    .mockResolvedValueOnce(null);
  expect(await metadata()).toEqual({});
  expect(await metadata()).toEqual({});
});
