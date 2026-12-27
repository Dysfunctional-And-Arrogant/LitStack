// Windows per-user file associations for the Literature Knowledge Base.
// Installation is intentionally handled outside the browser: DSH runs as a
// normal Windows process and can ask PowerShell to write HKCU UserChoice.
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

export const repoRootFromScript = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const windowsStateDir = () => path.join(process.env.LOCALAPPDATA || os.homedir(), 'DSH-PDF-Studio');
export const windowsAssociationStateFile = () => path.join(windowsStateDir(), 'associations-state.json');

export function defaultDshExecutable() {
  return process.env.DSH_NODE_EXECUTABLE || process.execPath;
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
    at: new Date().toISOString(),
  };
  if (report.ok) {
    try {
      await fsp.mkdir(windowsStateDir(), { recursive: true });
      await fsp.writeFile(windowsAssociationStateFile(), JSON.stringify({ formatVersion: 1, ...report }, null, 2), 'utf8');
    } catch { /* the association is still active if the marker cannot be written */ }
  }
  return report;
}

export async function removeWindowsFileAssociations(options = {}) {
  if (process.platform !== 'win32') throw new Error('文件关联只支持 Windows。');
  const repoRoot = path.resolve(options.repoRoot || repoRootFromScript);
  const script = path.join(repoRoot, 'scripts', 'windows', 'setup-file-associations.ps1');
  return runPowerShell(script, ['-Remove', '-RepoRoot', repoRoot], { cwd: repoRoot });
}

// Called from host apply(). Only the real Electron host runs automatic setup:
// unit tests (plain Node) must never mutate the user's Windows defaults. A
// tiny state file prevents every reload from overwriting a later user choice.
export function scheduleWindowsFileAssociations(options = {}) {
  if (process.platform !== 'win32') return false;
  if (!process.versions.electron) return false;
  if (process.env.DSH_PDF_STUDIO_DISABLE_ASSOCIATIONS === '1') return false;

  try {
    const state = JSON.parse(fs.readFileSync(windowsAssociationStateFile(), 'utf8'));
    const repoRoot = path.resolve(options.repoRoot || repoRootFromScript);
    const dshExe = options.dshExe || defaultDshExecutable();
    if (state.ok === true && state.repoRoot === repoRoot && state.dshExe === dshExe) return false;
  } catch { /* first launch */ }

  const timer = setTimeout(async () => {
    try {
      const report = await setupWindowsFileAssociations(options);
      if (!report.ok) console.warn('[dsh-pdf-studio] Windows file association setup failed:', report.stderr || report.stdout);
    } catch (error) {
      console.warn('[dsh-pdf-studio] Windows file association setup failed:', error?.message || error);
    }
  }, 1500);
  if (typeof timer.unref === 'function') timer.unref();
  return true;
}
