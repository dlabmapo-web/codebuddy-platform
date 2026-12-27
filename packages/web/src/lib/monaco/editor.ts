'use client';

import Editor, { loader } from '@monaco-editor/react';
import { monacoBase } from './files';

// Configure before any Editor mounts, including readonly solutions and live
// monitoring. A CDN worker can fail under the app's COEP policy in Safari.
loader.config({ paths: { vs: monacoBase } });

export default Editor;
