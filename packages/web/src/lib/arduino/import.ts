import {
  arduinoProject,
  exerciseProjectIssues,
  exerciseProjectSchema,
  sourceFileLimits,
  sourcePathError,
  type ExerciseProject,
} from '@cove/shared';

// Only allow the classroom profile's public headers and common AVR headers.
// This is a local preflight. The isolated compiler remains authoritative.
const headers = new Set([
  'Arduino.h', 'Wire.h', 'LiquidCrystal_I2C.h', 'DHT.h', 'DHT_U.h',
  'Adafruit_Sensor.h', 'Keypad.h', 'ButtonKing.h', 'Adafruit_NeoPixel.h',
  'Servo.h', 'SoftwareSerial.h', 'SPI.h', 'EEPROM.h', 'avr/pgmspace.h',
  'avr/interrupt.h', 'avr/io.h', 'math.h', 'stdint.h', 'stdlib.h',
  'string.h', 'stdio.h', 'ctype.h', 'limits.h',
]);
const secret = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:password|passwd|api_?key|secret|token)\b\s*(?:=\s*)?["'][^"'\r\n]+["']|\bAKIA[A-Z0-9]{16}\b/i;
type FileSource = Pick<File, 'name' | 'size' | 'arrayBuffer'>;
type Result =
  | { ok: true; entry: string; project: ExerciseProject }
  | { ok: false; reason: 'entry' | 'invalid' | 'limit' | 'secret' | 'dependency'; path?: string };

export async function importSketch(files: FileSource[], current: ExerciseProject): Promise<Result> {
  if (files.length > sourceFileLimits.files || files.reduce((n, f) => n + f.size, 0) > sourceFileLimits.chars * 4)
    return { ok: false, reason: 'limit' };
  const entries = files.filter(file => file.name.endsWith('.ino'));
  const main = entries[0];
  if (!main || entries.length !== 1) return { ok: false, reason: 'entry' };
  const project = arduinoProject();
  project.fileTree = current.fileTree;
  project.files = [];
  const seen = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for (const file of [main, ...files.filter(f => f !== main)]) {
    const path = file === main ? 'sketch.ino' : file.name;
    if (/^\.|[\\/\x00-\x1f]/.test(file.name) || sourcePathError(path, 'ARDUINO') || seen.has(path.toLowerCase()))
      return { ok: false, reason: 'invalid', path: file.name };
    seen.add(path.toLowerCase());
    let content: string;
    try {
      content = decoder.decode(await file.arrayBuffer());
    } catch {
      return { ok: false, reason: 'invalid', path: file.name };
    }
    if (secret.test(content)) return { ok: false, reason: 'secret', path };
    const prior = current.files.find(item => item.path === path);
    project.files.push({
      path, content, hidden: false, readOnly: prior?.readOnly ?? false,
      openByDefault: prior?.openByDefault ?? true,
    });
  }
  for (const file of project.files) {
    const source = file.content.replace(/\/\*[\s\S]*?\*\//g, ' ');
    for (const match of source.matchAll(/^[ \t]*#[ \t]*include[ \t]*[<"]([^">\r\n]+)[>"]/gm)) {
      const path = match[1]!;
      if (!headers.has(path) && !project.files.some(f => f.path === path && path.endsWith('.h')))
        return { ok: false, reason: 'dependency', path };
    }
  }
  if (!exerciseProjectSchema.safeParse(project).success || exerciseProjectIssues(project, 'ARDUINO').length)
    return { ok: false, reason: 'invalid' };
  return { ok: true, project, entry: main.name };
}
