// Which addresses a batch job or a session may open.
//
// A web address (http, https), an empty page (about:blank), a page given in the address itself (data:), or a
// file inside the folder the session filled from the files sent with it. Never any other file of the machine
// that runs the browser: what the page shows is returned and published, and those files are not the job's to
// publish (the checkout's .git/config holds the job's token, for one).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WHY = 'not a file of the machine that runs the browser (to open a page that lives in a file, send it with the session: docs/windows.md)';

// The file a file: address names, or null when it names none on this machine (another host, not a path).
function fileOf(url) {
  try { return path.resolve(fileURLToPath(url)); } catch { return null; }
}

// True when the address is a file inside `folder` (the session's own folder; none: no file is).
export function ownFile(url, folder) {
  if (!folder) return false;
  const file = fileOf(url);
  if (!file) return false;
  const rel = path.relative(path.resolve(folder), file);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// Why this address may not be opened, or null when it may.
export function refusal(address, folder = null) {
  const text = String(address ?? '').trim();
  let u;
  try { u = new URL(text); } catch { return `"${text.slice(0, 80)}" is not an address. Give a web address (http:// or https://).`; }
  if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'data:') return null;
  if (u.protocol === 'about:') return text.toLowerCase() === 'about:blank' ? null : 'Of the about: pages only about:blank can be opened.';
  if (u.protocol === 'file:') return ownFile(text, folder) ? null : `That address is a file outside what was sent with the session. Give a web address, ${WHY}.`;
  return `A "${u.protocol}" address is not opened. Give a web address (http:// or https://), ${WHY}.`;
}

export function assertAddress(address, folder = null) {
  const why = refusal(address, folder);
  if (why) throw new Error(why);
  return String(address).trim();
}

// Where a page ended up by itself (a link, a redirect, a frame): true when that is a file it may not show.
export const foreignFile = (url, folder = null) => /^file:/i.test(String(url || '')) && !ownFile(url, folder);
