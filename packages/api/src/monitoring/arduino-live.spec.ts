import { afterEach, expect, it, vi } from 'vitest';
import { arduinoLiveCapabilities } from './arduino-live.js';

afterEach(() => vi.unstubAllEnvs());

it('can restrict teacher editing independently of board status and follow', () => {
  vi.stubEnv('ARDUINO_LIVE_EDIT_ACADEMIES', '');
  vi.stubEnv('ARDUINO_LIVE_STATUS_ACADEMIES', 'alpha, beta');
  vi.stubEnv('ARDUINO_LIVE_FOLLOW_ACADEMIES', 'beta, gamma');
  expect(arduinoLiveCapabilities('alpha')).toEqual({ edit: false, status: true, follow: false });
  expect(arduinoLiveCapabilities('beta')).toEqual({ edit: false, status: true, follow: true });
  expect(arduinoLiveCapabilities('gamma')).toEqual({ edit: false, status: false, follow: false });
});
