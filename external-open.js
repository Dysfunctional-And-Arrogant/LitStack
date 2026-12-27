// Local queue between Windows file-association launchers and the running DSH
// client. A file is passed by path only; the browser still fetches its bytes
// through the normal local API. The queue is deliberately small and simple so
// that a missing window or an interrupted start never loses a request.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const EXTERNAL_OPEN_CITATION_EXTENSIONS = Object.freeze([
  '.ris', '.nbib', '.nb', '.bib', '.enw', '.ciw', '.isi',
]);

export function fileKindFromPath(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (EXTERNAL_OPEN_CITATION_EXTENSIONS.includes(ext)) return 'citation';
  return '';
}

export function externalOpenQueueDir(options = {}) {
  if (options.dir) return path.resolve(String(options.dir));
  if (process.env.DSH_PDF_STUDIO_QUEUE_DIR) return path.resolve(process.env.DSH_PDF_STUDIO_QUEUE_DIR);
  const base = process.env.LOCALAPPDATA || process.env.APPDATA || os.homedir();
  return path.join(base, 'DSH-PDF-Studio', 'open-queue');
}

export async function enqueueExternalOpen(filePath, options = {}) {
  const absolute = path.resolve(String(filePath || ''));
  const kind = fileKindFromPath(absolute);
  if (!kind) throw new Error('文献知识库只接收 PDF 与常见引文文件。');
  const stat = await fsp.stat(absolute);
  if (!stat.isFile()) throw new Error('要打开的不是文件。');
  const dir = externalOpenQueueDir(options);
  await fsp.mkdir(dir, { recursive: true });
  const id = crypto.randomUUID();
  const record = {
    v: 1,
    id,
    path: absolute,
    name: path.basename(absolute),
    kind,
    queuedAt: new Date().toISOString(),
  };
  const file = path.join(dir, `${Date.now().toString().padStart(16, '0')}-${id}.json`);
  await fsp.writeFile(file, JSON.stringify(record), 'utf8');
  return record;
}

function validQueuedRecord(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.path !== 'string' || !raw.path) return null;
  const absolute = path.resolve(raw.path);
  const kind = fileKindFromPath(absolute);
  if (!kind) return null;
  return {
    v: 1,
    id: typeof raw.id === 'string' ? raw.id : crypto.randomUUID(),
    path: absolute,
    name: path.basename(absolute),
    kind,
    queuedAt: typeof raw.queuedAt === 'string' ? raw.queuedAt : '',
  };
}

// Claim (and forget) the oldest valid request. Called by the client poll API;
// removing before returning ensures two open tabs never import the same file.
export async function takeExternalOpenRequest(options = {}) {
  const dir = externalOpenQueueDir(options);
  let names;
  try { names = await fsp.readdir(dir); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  const candidates = names.filter((name) => name.endsWith('.json')).sort();
  for (const name of candidates) {
    const file = path.join(dir, name);
    let raw = null;
    try { raw = JSON.parse((await fsp.readFile(file, 'utf8')).replace(/^\ufeff/, '')); } catch { /* stale or partial */ }
    try { await fsp.unlink(file); } catch { /* another reader won */ }
    const record = validQueuedRecord(raw);
    if (record) return record;
  }
  return null;
}
