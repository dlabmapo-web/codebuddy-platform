// Existing academy and live-visit permissions always apply. Optional allowlists
// narrow access during a rollout. An empty list disables that capability.
export function arduinoLiveCapabilities(academyId: string) {
  const allowed = (name: string) => {
    const value = process.env[`ARDUINO_LIVE_${name}_ACADEMIES`];
    return value === undefined || value.split(",").some(id => id.trim() === academyId);
  };
  const status = allowed("STATUS");
  return { edit: allowed("EDIT"), status, follow: status && allowed("FOLLOW") };
}
