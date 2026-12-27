import monacoPackage from 'monaco-editor/package.json';
import assets from './assets.json';

// The npm version also keys the asset URL so release upgrades are cache-safe.
export const monacoBase = `/monaco/${monacoPackage.version}-r${assets.revision}/vs`;

/** The large files every editor needs. `build-monaco.mjs` fails when one no longer exists. */
export const monacoFirstFiles = assets.firstFiles.map((file) => `${monacoBase}/${file}`);
