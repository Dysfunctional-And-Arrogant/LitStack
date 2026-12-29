// Windows 10/11 per-user file registration for LitStack.
// Windows owns the default-app choice (UserChoice / UserChoiceLatest). We only
// advertise our ProgIDs and let the operating system record the user's choice
// through Settings / Open With; never calculate or write the protected hash.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const WINDOWS_ASSOCIATION_PROGIDS = Object.freeze({
  pdf: 'DshPdfStudio.PDFDocument',
  citation: 'DshPdfStudio.CitationFile',
});

export const WINDOWS_FILE_ASSOCIATIONS = Object.freeze({
  '.pdf': WINDOWS_ASSOCIATION_PROGIDS.pdf,
  '.ris': WINDOWS_ASSOCIATION_PROGIDS.citation,
  '.nbib': WINDOWS_ASSOCIATION_PROGIDS.citation,
  '.nb': WINDOWS_ASSOCIATION_PROGIDS.citation,
  '.bib': WINDOWS_ASSOCIATION_PROGIDS.citation,
  '.enw': WINDOWS_ASSOCIATION_PROGIDS.citation,
  '.ciw': WINDOWS_ASSOCIATION_PROGIDS.citation,
  '.isi': WINDOWS_ASSOCIATION_PROGIDS.citation,
});

export const WINDOWS_REGISTERED_APPLICATION = 'LitStack.LiteratureKnowledgeBase';
export const WINDOWS_ASSOCIATION_FRIENDLY_NAME = 'LitStack 文献栈';
export const WINDOWS_ASSOCIATION_STATE_VERSION = 2;
const DEFAULT_APPS_URI = 'ms-settings:defaultapps';

export const repoRootFromScript = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const windowsStateDir = () => path.join(process.env.LOCALAPPDATA || os.homedir(), 'DSH-PDF-Studio');
export const windowsAssociationStateFile = () => path.join(windowsStateDir(), 'associations-state.json');

export function defaultDshExecutable() {
  return process.env.DSH_NODE_EXECUTABLE || process.execPath;
}

// The application-specific settings URI exists on Windows 11 (build 22000+).
// Windows 10 only has the generic Default Apps page. The workstation reports
// build 26300 even though some UI labels call it Windows 10 26H2, so the build
// number is the reliable discriminator here.
export function windowsBuildNumber(release = os.release()) {
  const match = String(release).match(/^\d+\.\d+\.(\d+)/);
  return match ? Number(match[1]) : 0;
}

export function windowsDefaultAppsSettingsUri(build = windowsBuildNumber()) {
  if (!Number.isFinite(build) || build < 22000) return DEFAULT_APPS_URI;
  return `${DEFAULT_APPS_URI}?registeredAppUser=${encodeURIComponent(WINDOWS_REGISTERED_APPLICATION)}`;
}

export function windowsFileAssociationsNeedPrompt(status) {
  if (!status?.defaults) return true;
  const current = String(status.defaults['.pdf'] || '').toLowerCase();
  return current !== WINDOWS_ASSOCIATION_PROGIDS.pdf.toLowerCase();
}

function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const full = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(full) ? full : 'powershell.exe';
}

function runPowerShell(script, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(powershellPath(), [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', script, ...args,
    ], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

function readState() {
  try { return JSON.parse(fs.readFileSync(windowsAssociationStateFile(), 'utf8')); }
  catch { return null; }
}

async function patchState(patch) {
  try {
    await fsp.mkdir(windowsStateDir(), { recursive: true });
    const previous = readState() || {};
    await fsp.writeFile(windowsAssociationStateFile(),
      JSON.stringify({ ...previous, ...patch }, null, 2), 'utf8');
  } catch { /* registration still stands if the marker cannot be written */ }
}

function parseStatusOutput(stdout) {
  const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean).reverse();
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && parsed.platform === 'win32') return parsed;
    } catch { /* try the previous non-empty line */ }
  }
  return null;
}

export async function getWindowsFileAssociationStatus(options = {}) {
  if (process.platform !== 'win32') return null;
  const repoRoot = path.resolve(options.repoRoot || repoRootFromScript);
  const script = path.join(repoRoot, 'scripts', 'windows', 'setup-file-associations.ps1');
  const result = await runPowerShell(script, ['-Status'], { cwd: repoRoot });
  if (result.code !== 0) throw new Error(result.stderr.trim() || `关联状态查询失败（${result.code}）。`);
  const parsed = parseStatusOutput(result.stdout);
  if (!parsed) throw new Error('Windows 未返回可解析的文件关联状态。');
  return { ...parsed, ok: true };
}

// Called explicitly from the host's first-run registration path. It only
// advertises candidates; no default handler is changed here.
export async function setupWindowsFileAssociations(options = {}) {
  if (process.platform !== 'win32') throw new Error('文件关联只支持 Windows。');
  const repoRoot = path.resolve(options.repoRoot || repoRootFromScript);
  const dshExe = options.dshExe || defaultDshExecutable();
  const script = path.join(repoRoot, 'scripts', 'windows', 'setup-file-associations.ps1');
  const result = await runPowerShell(script, ['-DshExe', dshExe, '-RepoRoot', repoRoot], { cwd: repoRoot });
  const report = {
    ok: result.code === 0 && result.stdout.includes('DSH-PDF-STUDIO-ASSOC-OK'),
    code: result.code,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
    repoRoot,
    dshExe,
    registeredApplication: WINDOWS_REGISTERED_APPLICATION,
    at: new Date().toISOString(),
  };
  if (report.ok) {
    await patchState({
      formatVersion: WINDOWS_ASSOCIATION_STATE_VERSION,
      ok: true,
      capabilitiesRegistered: true,
      registeredApplication: WINDOWS_REGISTERED_APPLICATION,
      repoRoot,
      dshExe,
      at: report.at,
      userRemoved: false,
    });
  }
  return report;
}

export async function openWindowsDefaultAppsSettings(options = {}) {
  if (process.platform !== 'win32') throw new Error('默认应用设置只支持 Windows。');
  const repoRoot = path.resolve(options.repoRoot || repoRootFromScript);
  const build = options.build ?? windowsBuildNumber();
  const uri = windowsDefaultAppsSettingsUri(build);
  const script = path.join(repoRoot, 'scripts', 'windows', 'setup-file-associations.ps1');
  const result = await runPowerShell(script, ['-OpenSettings', '-SettingsUri', uri], { cwd: repoRoot });
  if (result.code !== 0 || !result.stdout.includes('DSH-PDF-STUDIO-SETTINGS-OK')) {
    throw new Error(result.stderr.trim() || '无法打开 Windows 默认应用设置。');
  }
  return { ok: true, uri, build };
}

export async function removeWindowsFileAssociations(options = {}) {
  if (process.platform !== 'win32') throw new Error('文件关联只支持 Windows。');
  const repoRoot = path.resolve(options.repoRoot || repoRootFromScript);
  const script = path.join(repoRoot, 'scripts', 'windows', 'setup-file-associations.ps1');
  const result = await runPowerShell(script, ['-Remove', '-RepoRoot', repoRoot], { cwd: repoRoot });
  if (result.code === 0 && result.stdout.includes('DSH-PDF-STUDIO-ASSOC-REMOVED')) {
    await patchState({
      formatVersion: WINDOWS_ASSOCIATION_STATE_VERSION,
      ok: false,
      capabilitiesRegistered: false,
      userRemoved: true,
      removedAt: new Date().toISOString(),
    });
  }
  return result;
}

// Called from host apply(). Only the real Electron host runs automatic
// registration: unit tests (plain Node) must never mutate Windows defaults.
// The first v2 launch after installation registers capabilities and, when
// needed, opens the system Default Apps UI once for explicit user confirmation.
export function scheduleWindowsFileAssociations(options = {}) {
  if (process.platform !== 'win32') return false;
  if (!process.versions.electron) return false;
  if (process.env.DSH_PDF_STUDIO_DISABLE_ASSOCIATIONS === '1') return false;

  const state = readState();
  if (state?.userRemoved === true) return false;
  const repoRoot = path.resolve(options.repoRoot || repoRootFromScript);
  const dshExe = options.dshExe || defaultDshExecutable();
  const current = state?.formatVersion === WINDOWS_ASSOCIATION_STATE_VERSION
    && state.ok === true && state.capabilitiesRegistered === true
    && state.repoRoot === repoRoot && state.dshExe === dshExe;
  if (current) return false;

  const timer = setTimeout(async () => {
    try {
      const report = await setupWindowsFileAssociations(options);
      if (!report.ok) {
        console.warn('[dsh-pdf-studio] Windows file association registration failed:', report.stderr || report.stdout);
        return;
      }
      let status = null;
      try { status = await getWindowsFileAssociationStatus({ repoRoot }); }
      catch (error) { console.warn('[dsh-pdf-studio] Windows file association probe failed:', error?.message || error); }
      const prompt = windowsFileAssociationsNeedPrompt(status);
      if (prompt && !readState()?.firstDefaultPromptAt) {
        try {
          const opened = await openWindowsDefaultAppsSettings({ build: status?.windowsBuild });
          await patchState({
            firstDefaultPromptAt: new Date().toISOString(),
            firstDefaultPromptUri: opened.uri,
          });
        } catch (error) {
          console.warn('[dsh-pdf-studio] opening Windows Default Apps settings failed:', error?.message || error);
        }
      } else if (!prompt) {
        await patchState({ firstDefaultCheckedAt: new Date().toISOString() });
      }
    } catch (error) {
      console.warn('[dsh-pdf-studio] Windows file association registration failed:', error?.message || error);
    }
  }, 1500);
  if (typeof timer.unref === 'function') timer.unref();
  return true;
}
