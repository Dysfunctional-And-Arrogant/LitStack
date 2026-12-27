import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  EXTERNAL_OPEN_CITATION_EXTENSIONS,
  fileKindFromPath,
  externalOpenQueueDir,
  enqueueExternalOpen,
  takeExternalOpenRequest,
} from '../external-open.js';
import {
  WINDOWS_ASSOCIATION_PROGIDS,
  scheduleWindowsFileAssociations,
} from '../scripts/windows/associations.mjs';

test('external opens accept PDF and common citation exports only', () => {
  assert.equal(fileKindFromPath('C:\\papers\\Paper.PDF'), 'pdf');
  for (const ext of ['.ris', '.nbib', '.nb', '.bib', '.enw', '.ciw', '.isi']) {
    assert.equal(fileKindFromPath(`C:\\papers\\export${ext}`), 'citation');
    assert.ok(EXTERNAL_OPEN_CITATION_EXTENSIONS.includes(ext));
  }
  assert.equal(fileKindFromPath('C:\\papers\\notes.txt'), '');
  assert.equal(fileKindFromPath('C:\\papers\\paper.pdf.bak'), '');
});

test('external open queue keeps a valid path, drains oldest first and ignores stale entries', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-pdf-external-open-'));
  try {
    assert.equal(externalOpenQueueDir({ dir }), path.resolve(dir));
    const pdf = path.join(dir, 'Paper.PDF');
    const ris = path.join(dir, 'export.RIS');
    await fsp.writeFile(pdf, '%PDF-1.4 test');
    await fsp.writeFile(ris, 'TY  - JOUR\nTI  - Test\nER  -\n');

    await assert.rejects(enqueueExternalOpen(path.join(dir, 'notes.txt'), { dir }), /只接收/);
    const first = await enqueueExternalOpen(pdf, { dir });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await enqueueExternalOpen(ris, { dir });
    assert.equal(first.kind, 'pdf');
    assert.equal(second.kind, 'citation');
    assert.equal(first.path, path.resolve(pdf));
    assert.equal(second.name, 'export.RIS');

    await fsp.writeFile(path.join(dir, '0000000000000001-invalid.json'), JSON.stringify({ path: 'C:\\x\\bad.txt', id: 'bad' }));
    const one = await takeExternalOpenRequest({ dir });
    const two = await takeExternalOpenRequest({ dir });
    assert.deepEqual([one.path, two.path], [path.resolve(pdf), path.resolve(ris)]);
    assert.equal(await takeExternalOpenRequest({ dir }), null);
    assert.deepEqual(await fsp.readdir(dir).then((items) => items.filter((name) => name.endsWith('.json'))), []);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('automatic file-association setup is limited to the Electron host and has stable ProgIDs', () => {
  assert.equal(WINDOWS_ASSOCIATION_PROGIDS.pdf, 'DshPdfStudio.PDFDocument');
  assert.equal(WINDOWS_ASSOCIATION_PROGIDS.citation, 'DshPdfStudio.CitationFile');
  // Unit tests run with plain Node; schedule must be a no-op there and never
  // touch the current Windows default applications.
  assert.equal(scheduleWindowsFileAssociations(), false);
});
