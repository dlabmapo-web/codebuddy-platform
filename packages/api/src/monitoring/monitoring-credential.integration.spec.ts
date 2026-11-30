import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { expect, it, vi } from 'vitest';
import { SupabaseAuthService } from '../auth/supabase-auth.service.js';
import type { SupabaseIdentity } from '../auth/auth.types.js';
import type { ApiEnvironment } from '../config/env.schema.js';
import type { PrismaService } from '../database/prisma.service.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { DlabPolicyService } from '../integrations/dlab/dlab-policy.service.js';
import type { DlabStateService } from '../integrations/dlab/dlab-state.service.js';
import { MonitoringCredential } from './monitoring-credential.js';

const databaseUrl = process.env.COVE_INTEGRATION_DATABASE_URL;
it.skipIf(!databaseUrl)('uses one SQL statement for verified renewal and none on duplicate delivery', async () => {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl! }), log: [{ emit: 'event', level: 'query' }] });
  let statements = 0;
  prisma.$on('query', () => { statements++; });
  const config = new ConfigService({ SUPABASE_URL: 'http://127.0.0.1:4320', SUPABASE_SECRET_KEY: 'local-test' }) as ConfigService<ApiEnvironment, true>;
  const policy = new DlabPolicyService(prisma as unknown as PrismaService, {} as DlabStateService, config);
  const auth = new SupabaseAuthService(config, policy);
  const identity = { authUserId: randomUUID(), sessionId: randomUUID(), accessTokenExpiresAt: Date.now() + 120_000 } as SupabaseIdentity;
  // Only the external identity provider is stubbed. Run the actual session
  // authorization and eligibility reader against disposable PostgreSQL.
  vi.spyOn(auth, 'verifyTokenClaims').mockResolvedValue({ ...identity, accessTokenExpiresAt: Date.now() + 360_000 });
  const credential = new MonitoringCredential(auth, 'original', identity, vi.fn(), vi.fn());
  try {
    expect(await credential.renew('next')).toBe(true);
    expect(statements).toBe(1);
    expect(await credential.renew('next')).toBe(true);
    expect(statements).toBe(1);
  } finally { credential.close(); await prisma.$disconnect(); }
});
