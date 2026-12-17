import 'server-only';

/** Mirror the API pilot list without exposing other academy IDs in the browser. */
export function canOfferArduino(academyId: string) {
  const allowed = (process.env.ARDUINO_AUTHORING_ACADEMIES ?? '').split(',').map(id => id.trim());
  return process.env.NEXT_PUBLIC_ARDUINO_ENABLED === 'true' &&
    (process.env.ARDUINO_AUTHORING_ALL_ACADEMIES === 'true' || allowed.includes(academyId) ||
      (process.env.NODE_ENV !== 'production' && allowed.includes('*')));
}
