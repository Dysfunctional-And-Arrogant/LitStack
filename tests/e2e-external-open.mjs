// External file-open bridge: a PDF from Windows is a plain open; citation files
// go into the currently open library, or prompt the user when none is open.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { enqueueExternalOpen, takeExternalOpenRequest } from '../external-open.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const artifacts = path.join(__dirname, 'artifacts');
await fsp.mkdir(artifacts, { recursive: true });

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const testRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-pdf-external-open-e2e-'));
const queueDir = path.join(testRoot, 'queue');
await fsp.mkdir(queueDir, { recursive: true });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
let child;
let serverLog = '';
let browser;
let page;

try {
  const pdfPath = path.join(testRoot, 'outside.pdf');
  const pdf = await PDFDocument.create();
  const blankPage = pdf.addPage([420, 560]);
  blankPage.drawText('Opened from Windows, not imported', { x: 42, y: 500, size: 14 });
  await fsp.writeFile(pdfPath, await pdf.save());

  const citationA = path.join(testRoot, 'first-export.ris');
  await fsp.writeFile(citationA, `TY  - JOUR
TI  - External first citation
AU  - Smith, Ada
JO  - Journal of Tests
PY  - 2026
DO  - 10.1000/external.first
ER  -
`);
  const citationB = path.join(testRoot, 'second-export.enw');
  await fsp.writeFile(citationB, `%0 Journal Article
%T External second citation
%A Doe, Jane
%J Journal of Tests
%D 2026
%R 10.1000/external.second
`);

  child = spawn(process.execPath, [path.join(__dirname, 'ui-harness.mjs'), '--port', String(port), '--hold'], {
    cwd: root,
    env: { ...process.env, DSH_PDF_STUDIO_QUEUE_DIR: queueDir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (chunk) => { serverLog += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverLog += chunk.toString(); });
  let exited = false;
  child.on('exit', () => { exited = true; });
  const readyDeadline = Date.now() + 20000;
  while (Date.now() < readyDeadline) {
    if (exited) throw new Error(`UI harness exited early: ${serverLog}`);
    try {
      const res = await fetch(`${base}/api/pdf-studio/meta`);
      if (res.ok) break;
    } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const alive = await fetch(`${base}/api/pdf-studio/meta`).then((res) => res.ok).catch(() => false);
  assert(alive, `UI harness did not start: ${serverLog}`);

  // A direct API check avoids a stale queued request if a previous run crashed.
  assert(await takeExternalOpenRequest({ dir: queueDir }) === null, 'queue should start empty');

  browser = await chromium.launch({
    executablePath: process.env.PDF_STUDIO_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    headless: true,
    args: ['--no-sandbox'],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error?.stack || error)));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  let createRequests = 0;
  let openRequests = 0;
  let citationImportRequests = 0;
  page.on('request', (request) => {
    if (request.method() !== 'POST') return;
    const url = request.url();
    if (url.includes('/api/pdf-studio/libraries/create-here')) createRequests += 1;
    if (url.includes('/api/pdf-studio/libraries/open')) openRequests += 1;
    if (new URL(url).pathname.endsWith('/api/pdf-studio/libraries/import')) citationImportRequests += 1;
  });
  await page.route('**/api/pdf-studio/libraries/enrich', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, matched: false, document: { id: 'stub-document' } }),
  }));

  await page.goto(`${base}/?external=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.pdfs-kb-home', { timeout: 15000 });
  await page.screenshot({ path: path.join(artifacts, 'external-home.png') });

  // The sidebar entry should still render the selected blue-black icon, not a
  // randomly missing or stale icon component.
  const sidebarIconType = await page.evaluate(() => {
    const element = window.__dshPDFTest.sidebar;
    if (!element || typeof element.type !== 'function') return '';
    const rendered = element.type(element.props);
    return rendered?.type?.name || '';
  });
  assert(sidebarIconType === 'StudioIcon', `sidebar icon should use StudioIcon, got: ${sidebarIconType}`);

  // 1) External PDF: open the document, do NOT create a library or import it.
  await enqueueExternalOpen(pdfPath, { dir: queueDir });
  await page.waitForSelector('.pdfs-app', { timeout: 15000 });
  await page.waitForSelector('.pdfs-sheet', { timeout: 30000 });
  assert(await page.locator('.pdfs-topbar .pdfs-brand-mark svg').count() === 1,
    'the PDF editor should show the selected icon in its brand');
  const tabName = await page.locator('.pdfs-tab.is-active .pdfs-tab-name').innerText();
  assert(tabName.includes('outside.pdf'), `PDF tab should show the external file name, got: ${tabName}`);
  assert(createRequests === 0 && openRequests === 0, 'external PDF must not create or open a knowledge base');
  assert(citationImportRequests === 0, 'external PDF must not be imported into a library');
  const selectedPanels = await page.evaluate(() => window.__dshPDFTest.layout.selectedPanels);
  assert(selectedPanels.includes('pdf-studio'), 'external request should select the knowledge-base panel');
  await page.screenshot({ path: path.join(artifacts, 'external-pdf-open.png') });

  await page.locator('.pdfs-tab.is-active .pdfs-tab-close').click();
  await page.waitForSelector('.pdfs-kb-home', { timeout: 15000 });

  // 2) External RIS with no open library: ask whether to create or pick one.
  await enqueueExternalOpen(citationA, { dir: queueDir });
  await page.waitForSelector('.pdfs-external-dialog', { timeout: 15000 });
  const dialogText = await page.locator('.pdfs-external-dialog').innerText();
  assert(dialogText.includes('要把这引文文件加到哪个知识库？')
    && dialogText.includes('first-export.ris')
    && dialogText.includes('新建知识库')
    && dialogText.includes('选择已有知识库'), 'the no-library citation prompt should be self-explanatory');
  assert(citationImportRequests === 0, 'citation must wait for a chosen library before importing');
  await page.screenshot({ path: path.join(artifacts, 'external-citation-prompt.png') });

  const newLibraryDir = path.join(testRoot, '新引文库');
  await fsp.mkdir(newLibraryDir);
  await page.evaluate((dir) => {
    window.__DSH_DIRECTORY_PICKER__ = { pick: async () => dir };
  }, newLibraryDir);
  await page.locator('.pdfs-external-dialog button', { hasText: '新建知识库' }).click();
  await page.waitForSelector('.pdfs-kb', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.pdfs-kb-card').length === 1, null, { timeout: 20000 });
  assert(createRequests === 1 && citationImportRequests === 1,
    'create path should create the library and import the pending citation exactly once');
  assert(fs.existsSync(path.join(newLibraryDir, 'library.sqlite')), 'new library should have its SQLite database');
  assert(await page.locator('.pdfs-external-dialog').count() === 0, 'prompt should disappear after choosing a library');
  assert((await page.locator('.pdfs-kb-card').innerText()).includes('External first citation'),
    'the imported RIS record should appear in the library list');
  await page.screenshot({ path: path.join(artifacts, 'external-citation-created-library.png') });

  // 3) With a library open, another citation comes straight in without a prompt.
  await enqueueExternalOpen(citationB, { dir: queueDir });
  await page.waitForFunction(() => document.querySelectorAll('.pdfs-kb-card').length === 2, null, { timeout: 20000 });
  assert(citationImportRequests === 2, 'open-library citation should import immediately exactly once');
  assert(await page.locator('.pdfs-external-dialog').count() === 0,
    'no library choice prompt should be shown while a library is open');
  assert((await page.locator('.pdfs-kb').innerText()).includes('External second citation'),
    'the second citation should appear in the open library');

  // 4) After closing the library, choose the existing library instead of a new one.
  await page.locator('.pdfs-kb-toolbar button', { hasText: '关闭知识库' }).click();
  await page.waitForSelector('.pdfs-kb-home', { timeout: 15000 });
  const thirdCitation = path.join(testRoot, 'third-export.nbib');
  await fsp.writeFile(thirdCitation, `PMID- 99900001
TI  - External third citation
AU  - Lee, Kai
JT  - Journal of Tests
DP  - 2026
AB  - A plain test record.
`);
  await enqueueExternalOpen(thirdCitation, { dir: queueDir });
  await page.waitForSelector('.pdfs-external-dialog', { timeout: 15000 });
  await page.evaluate((dir) => {
    window.__DSH_DIRECTORY_PICKER__ = { pick: async () => dir };
  }, newLibraryDir);
  await page.locator('.pdfs-external-dialog button', { hasText: '选择已有知识库' }).click();
  await page.waitForSelector('.pdfs-kb', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.pdfs-kb-card').length === 3, null, { timeout: 20000 });
  assert(openRequests === 1 && citationImportRequests === 3,
    'existing-library path should open it and import the pending citation exactly once');
  assert((await page.locator('.pdfs-kb').innerText()).includes('External third citation'),
    'the NBIB record should appear in the reopened library');
  await page.screenshot({ path: path.join(artifacts, 'external-citation-reopened-library.png') });

  assert(await takeExternalOpenRequest({ dir: queueDir }) === null, 'all external requests should be consumed');
  if (errors.length) throw new Error(`browser errors: ${JSON.stringify(errors)}`);
  console.log('External file-open UI E2E OK');
} catch (error) {
  if (page) await page.screenshot({ path: path.join(artifacts, 'external-open-failure.png') }).catch(() => {});
  console.error(error);
  if (serverLog) console.error('harness output:\n' + serverLog.slice(-4000));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (!child?.killed) child?.kill();
  await fsp.rm(testRoot, { recursive: true, force: true }).catch(() => {});
}
