// Disposable classroom only. Never ship a teacher key or an academy deck with this suite.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { arduinoProject, starterBundleFor } from '@cove/shared';

export const weights = [5, 5, 5, 5, 10, 5, 10, 10, 20, 25];
const directory = process.env.COVE_PRIVATE_MIDTERM;
const sample = {
  sensors: [
    'Light',
    'Humidity',
    'Tilt',
    'Touch',
    'Temperature',
    'Microphone',
    'Button',
    'Joystick',
    'Magnet',
    'Buzzer',
    'Infrared',
    'LED',
    'Display',
  ],
  pins: 'A1,12',
  questions: [
    'What is an Arduino?',
    'Order the thirteen components by number.',
    'Give the first two pin labels, separated by a comma.',
    'Configure digital pin 9 for output.',
    'Switch the active-high LED on pin 9 on.',
    'Explain debugging.',
    'Read analog pin A0.',
    'Explain mapping 0–1023 to 0–180.',
    'Count claps on the second line. Reset on the seventeenth clap.',
    'Control a crossing using distance, color, sound and a servo.',
  ],
};
export const exam = directory ? JSON.parse(readFileSync(join(directory, 'exam.json'), 'utf8')) : sample;
if (exam.questions.length !== 10 || exam.sensors.length !== 13 || new Set(exam.sensors).size !== 13)
  throw Error('Unexpected exam format');
export const responses = [
  'A programmable board and tools for reading inputs and controlling outputs.',
  null,
  exam.pins,
  'pinMode(9, OUTPUT);',
  'digitalWrite(9, HIGH);',
  'Find the cause of an error, fix it and retest.',
  'analogRead(A0);',
  'Scale the input proportionally so 0 becomes 0 and 1023 becomes 180.',
];

export async function examDiagram() {
  if (directory) return readFileSync(join(directory, 'diagram.png'));
  const labels = sample.sensors.map(
    (s, i) =>
      '<text x="' +
      (16 + 180 * (i % 3)) +
      '" y="' +
      (28 + 38 * Math.floor(i / 3)) +
      '">' +
      (i + 1) +
      '. ' +
      s +
      ([' A1', ' 12'][i] ?? '') +
      '</text>',
  );
  return sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="200"><rect width="100%" height="100%" fill="white"/><g font-family="sans-serif" font-size="16">' +
        labels.join('') +
        '</g></svg>',
    ),
  )
    .png()
    .toBuffer();
}

export function midterm(pictureId) {
  const image = '<p><img src="cove-asset:' + pictureId + '" alt="Numbered components"></p>';
  const options = exam.sensors.map((content) => ({ id: randomUUID(), content }));
  const titles = [
    'Arduino',
    'Sensor order',
    'Pin labels',
    'Output mode',
    'LED command',
    'Debugging',
    'Analog reading',
    'Mapping',
    'Clap counter',
    'Pedestrian crossing',
  ];
  const materials = exam.questions.map((question, i) => {
    const item = { id: randomUUID(), position: i + 1, title: titles[i], isVisible: true };
    if (i === 1)
      return {
        ...item,
        type: 'MULTIPLE_CHOICE',
        manualMaterial: {
          create: {
            multipleChoice: {
              version: 1,
              question,
              problemDescription: image,
              selectionMode: 'ORDERED',
              shuffleOptions: true,
              options,
              correctOptionIds: options.map((o) => o.id),
            },
          },
        },
      };
    if (i < 8) {
      const manual = [0, 5, 7].includes(i);
      return {
        ...item,
        type: 'WRITTEN_RESPONSE',
        manualMaterial: {
          create: {
            description: i === 2 ? image : '',
            shortAnswer: {
              version: 1,
              question,
              gradingMode: manual ? 'MANUAL' : 'EXACT',
              expectedAnswer: manual ? '' : responses[i],
              pattern: '',
              explanationEnabled: false,
              explanation: '',
            },
          },
        },
      };
    }
    const project = arduinoProject('void setup() {}\nvoid loop() {}\n');
    return {
      ...item,
      type: 'PROGRAMMING_EXERCISE',
      programmingExercise: {
        create: {
          externalKey: 'rehearsal-' + i,
          language: 'ARDUINO',
          sourceProject: project,
          starterCode: starterBundleFor(project),
          description: question,
          difficulty: 'EASY',
          submissionPolicy: 'MANUAL_REVIEW',
          manualIncludeInScore: true,
        },
      },
    };
  });
  return {
    externalKey: 'rehearsal',
    title: 'Arduino midterm rehearsal',
    kind: 'TEST',
    position: 3,
    isVisible: true,
    test: {
      create: {
        timeLimitMinutes: 50,
        showScoreOnFinish: true,
        reviewAfterEnd: true,
        usePreparation: false,
        points: Object.fromEntries(materials.map((q, i) => [q.id, weights[i] * 100])),
      },
    },
    materials: { create: materials },
  };
}

// Preserve slide order, including image-only slides. The text preview is staff-only.
export async function stageTeacherSlides(db, courseModuleId) {
  const slides = JSON.parse(readFileSync(join(directory, 'teacher-text.json'), 'utf8'));
  const decks = JSON.parse(readFileSync(join(directory, 'verified.json'), 'utf8')).filter((d) => d.slides);
  const lectures = decks.map((d) => ({
    id: randomUUID(),
    courseModuleId,
    position: 3 + d.week,
    title: d.title,
    externalKey: d.id,
    isVisible: false,
  }));
  const materials = [];
  const bodies = [];
  for (const [i, deck] of decks.entries()) {
    const pages = slides.filter((s) => s.sourceId === deck.id);
    if (pages.length !== deck.slides) throw Error('Missing slides');
    for (const [j, slide] of pages.entries()) {
      if (slide.page !== j + 1 || slide.week !== deck.week) throw Error('Incorrect slide order');
      const id = randomUUID();
      materials.push({
        id,
        lectureId: lectures[i].id,
        type: 'EXPLANATION',
        title: 'Slide ' + slide.page,
        position: slide.page,
        isVisible: false,
      });
      const text = slide.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      bodies.push({ materialId: id, body: '<p>' + text + '</p>' });
    }
  }
  if (decks.length !== 11 || bodies.length !== slides.length) throw Error('Incomplete course');
  const [, , , stored, positions] = await db.$transaction([
    db.lecture.createMany({ data: lectures }),
    db.material.createMany({ data: materials }),
    db.explanationMaterial.createMany({ data: bodies }),
    db.explanationMaterial.findMany({
      where: {
        material: { isVisible: false, lecture: { courseModuleId, isVisible: false } },
      },
      select: { materialId: true, body: true },
    }),
    db.material.findMany({
      where: { isVisible: false, lecture: { courseModuleId, isVisible: false } },
      select: { id: true, lectureId: true, position: true },
    }),
  ]);
  const locations = new Map(positions.map((row) => [row.id, row]));
  for (const item of materials) {
    const data = locations.get(item.id);
    if (data?.lectureId !== item.lectureId || data.position !== item.position)
      throw Error('Private slide moved during import');
  }
  const copied = new Map(stored.map((row) => [row.materialId, row.body]));
  if (copied.size !== slides.length || bodies.some((row) => copied.get(row.materialId) !== row.body))
    throw Error('Private text round trip failed');
  console.log('Verified hidden teacher slide texts and positions', copied.size);
}
