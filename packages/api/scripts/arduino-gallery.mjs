// A private run may include exam prompts. Keep the gallery local.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const directory = process.argv[2];
if (!directory) throw Error('Expected a completed Arduino browser test directory');
const frames = [
  ['welcome', 'Arduino Lab', 'Students can hide the guide and reopen it using the info button.'],
  ['workspace', 'LCD workspace', 'The sketch, submission status and USB controls share one workspace.'],
  ['serial-menu', 'Serial monitor', 'Choose a line ending or change the baud rate on a simulated Uno.'],
  [
    'midterm-9',
    'Question 9 · Clap counter',
    'The Uno build passed simulated upload verification before submission.',
  ],
  ['midterm-10', 'Question 10 · Pedestrian crossing', 'The second practical uses the same timed attempt.'],
  ['midterm-end', 'Finish the midterm', 'All ten responses were submitted. Five require teacher review.'],
  [
    'midterm-grades',
    'Teacher gradebook',
    'Test grades of 80% on the two practicals contribute 16 and 20 points.',
  ],
  ['midterm-score', 'Student result', 'The assigned test scores add up to 91 out of 100.'],
  [
    'exam-practical',
    'Timed Arduino practical',
    'The clock keeps running during compilation and simulated upload. Students submit separately.',
  ],
  ['author-import', 'Review classroom files', 'Preview the sketch and header before replacing the draft.'],
  [
    'exam-order',
    'Order the steps',
    'Arrange the answers by dragging or using the arrow buttons, then submit.',
  ],
  ['plot-uno', 'Plot serial values', 'The same simulated Uno stream feeds the text monitor and the graph.'],
  [
    'lcd',
    'Compile the LCD sketch',
    'The real compiler built this sketch and its header for both Uno R3 and Mega 2560.',
  ],
  [
    'author-editor',
    'Create a lesson',
    'A teacher can reopen the saved project, edit headers and choose the hand-in policy.',
  ],
  ['compiled', 'Build Blink', 'Students can compile a sketch without connecting a board.'],
  ['errors', 'Find a mistake', 'The compiler reports the error for both boards. Upload stays disabled.'],
  ['runs', 'Inspect a Run', 'Compile history is separate from official submissions.'],
  ['receipt', 'Hand in the sketch', 'A saved receipt confirms that the teacher can review this version.'],
  [
    'graded',
    'Review the submitted files',
    'The teacher published a score of 95 out of 100 and written feedback.',
  ],
  ['feedback', 'Read the feedback', 'The student can return to the lesson and see the published review.'],
  [
    'simulated-uno',
    'Uno R3 · simulated USB',
    'Real firmware was written to a simulated serial port and read back. No physical board was connected.',
  ],
  [
    'simulated-mega',
    'Mega 2560 · simulated USB',
    'The Mega test verified simulated flash readback and serial echo. Physical hardware still needs a separate test.',
  ],
];
const sections = await Promise.all(
  frames.map(async ([id, title, description], index) => {
    const data = (await readFile(join(directory, id + '.png'))).toString('base64');
    return `<section id="${id}"><h2><span>${String(index + 1).padStart(2, '0')}</span>${title}</h2>
  <p>${description}</p><img alt="${title}" src="data:image/png;base64,${data}"></section>`;
  }),
);
const page = `<!DOCTYPE html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cove · Arduino classroom</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f6fb;color:#11233e;font:16px/1.5 system-ui,sans-serif}
main{max-width:1510px;margin:auto;padding:28px 4vw}header{border-bottom:1px solid #ccd7e3;padding-bottom:20px}
b,span{color:#096a62}h1{font-size:clamp(30px,4vw,54px);letter-spacing:-.04em;margin:6px 0}
h2{font-size:clamp(21px,2vw,31px);letter-spacing:-.03em;margin:0}p{margin:5px 0 18px;color:#41546c}
a{color:#1458ba;text-underline-offset:4px}nav{display:flex;flex-wrap:wrap;gap:8px 20px}
span{font-variant-numeric:tabular-nums;margin-right:.65em;font-size:.74em}section{margin:32px 0 55px;scroll-margin:24px}
img{display:block;width:100%;height:auto;border:1px solid #d4dce5;border-radius:9px;box-shadow:0 8px 30px #273a5110}
@media print{header{display:none}section{break-inside:avoid;break-after:page}img{max-height:83vh;object-fit:contain}}
</style><main><header><b>COVE &nbsp; / &nbsp; LOCALHOST &nbsp; / &nbsp; CHROMIUM</b>
<h1>Arduino classroom</h1><p>Browser screenshots using synthetic student and teacher accounts. The compiler runs locally. USB devices are simulated.</p>
<nav><a href="#midterm-9">Midterm</a><a href="#midterm-grades">Grades</a><a href="#exam-practical">Timed practical</a><a href="#author-import">Import</a><a href="#exam-order">Ordering</a><a href="#plot-uno">Serial plot</a><a href="#author-editor">Authoring</a><a href="#lcd">Compile</a><a href="#errors">Diagnostics</a><a href="#runs">History</a><a href="#receipt">Submission</a><a href="#graded">Review</a><a href="#feedback">Student feedback</a><a href="#simulated-uno">Simulated USB</a></nav>
</header>${sections.join('\n')}<a href="#">Back to top</a></main></html>`;
await writeFile(join(directory, 'index.html'), page, { mode: 0o600 });
