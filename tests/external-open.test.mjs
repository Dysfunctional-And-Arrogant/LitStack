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
  WINDOWS_FILE_ASSOCIATIONS,
  WINDOWS_REGISTERED_APPLICATION,
  WINDOWS_ASSOCIATION_FRIENDLY_NAME,
  windowsBuildNumber,
  windowsDefaultAppsSettingsUri,
  windowsFileAssociationsNeedPrompt,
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

test('Windows 10 and 11 use the correct system Default Apps UI without hash writes', async () => {
  assert.equal(windowsBuildNumber('10.0.19045.0'), 19045);
  assert.equal(windowsBuildNumber('10.0.26300.10251'), 26300);
  assert.equal(windowsBuildNumber('not-a-version'), 0);
  assert.equal(windowsDefaultAppsSettingsUri(19045), 'ms-settings:defaultapps');
  assert.equal(
    windowsDefaultAppsSettingsUri(22000),
    'ms-settings:defaultapps?registeredAppUser=LitStack.LiteratureKnowledgeBase',
  );
  assert.equal(
    windowsDefaultAppsSettingsUri(26300),
    'ms-settings:defaultapps?registeredAppUser=LitStack.LiteratureKnowledgeBase',
  );
  assert.equal(WINDOWS_REGISTERED_APPLICATION, 'LitStack.LiteratureKnowledgeBase');
  assert.equal(WINDOWS_ASSOCIATION_FRIENDLY_NAME, 'LitStack 文献栈');
  assert.deepEqual(WINDOWS_FILE_ASSOCIATIONS, {
    '.pdf': 'DshPdfStudio.PDFDocument',
    '.ris': 'DshPdfStudio.CitationFile',
    '.nbib': 'DshPdfStudio.CitationFile',
    '.nb': 'DshPdfStudio.CitationFile',
    '.bib': 'DshPdfStudio.CitationFile',
    '.enw': 'DshPdfStudio.CitationFile',
    '.ciw': 'DshPdfStudio.CitationFile',
    '.isi': 'DshPdfStudio.CitationFile',
  });
  assert.equal(windowsFileAssociationsNeedPrompt({ defaults: { '.pdf': 'MSEdgePDF' } }), true);
  assert.equal(windowsFileAssociationsNeedPrompt({ defaults: { '.pdf': WINDOWS_ASSOCIATION_PROGIDS.pdf } }), false);
  assert.equal(windowsFileAssociationsNeedPrompt(null), true);
});

test('Windows association script advertises capabilities and never calls the old SFTA default writer', async () => {
  const script = await fsp.readFile(new URL('../scripts/windows/setup-file-associations.ps1', import.meta.url), 'utf8');
  assert.match(script, /Software\\RegisteredApplications/);
  assert.match(script, /Software\\LitStack\\Capabilities/);
  assert.match(script, /ApplicationDescription/);
  assert.match(script, /ApplicationIcon/);
  assert.match(script, /FileAssociations/);
  assert.match(script, /FriendlyAppName/);
  assert.doesNotMatch(script, /Set-FTA|Remove-FTA/);
  assert.doesNotMatch(script, /\bSFTA\.ps1\b/);
});
