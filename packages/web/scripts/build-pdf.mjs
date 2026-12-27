import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Server and client webpack builds can give the same worker different hashes.
// Use the installed PDF.js version so the HTML and the engine agree on its URL.
const require = createRequire(import.meta.url);
const { version } = require('pdfjs-dist/package.json');
const directory = new URL(`../public/pdfjs/${version}/`, import.meta.url);
await mkdir(directory, { recursive: true });
await copyFile(require.resolve('pdfjs-dist/build/pdf.worker.min.mjs'), new URL('pdf.worker.min.mjs', directory));
