import { firefox } from 'playwright'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const c = await firefox.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'x-')), { channel: 'moz-firefox', headless: false, viewport: null });
const p = c.pages()[0]; let n = 0; p.on('filechooser', () => n++);
await p.setContent('<input type=file id=a hidden><button id=b onclick="a.click()">pick</button><button id=c onclick="const i=document.createElement(\'input\');i.type=\'file\';i.click()">loose</button><input type=file id=d>');
for (const sel of ['#b', '#b', '#c', '#c', '#d', '#d', '#b']) { const was = n; await p.click(sel); await p.waitForTimeout(1200); console.log('chooser', sel, n - was); }
await p.setInputFiles('#a', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') }); { const was = n; await p.click('#b'); await p.waitForTimeout(1200); console.log('chooser after files were set', n - was); }
await c.close();
