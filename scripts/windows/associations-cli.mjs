import path from 'node:path';
import fs from 'node:fs';
import {
  setupWindowsFileAssociations,
  removeWindowsFileAssociations,
  getWindowsFileAssociationStatus,
  openWindowsDefaultAppsSettings,
  windowsAssociationStateFile,
  defaultDshExecutable,
} from './associations.mjs';

const args = process.argv.slice(2);
const action = args.find((arg) => !arg.startsWith('--')) || 'status';
const getOption = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : '';
};
const dshExe = getOption('--dsh-exe') || defaultDshExecutable();

try {
  if (action === 'setup') {
    const report = await setupWindowsFileAssociations({ dshExe });
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  } else if (action === 'remove') {
    const report = await removeWindowsFileAssociations();
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.code === 0 ? 0 : 1);
  } else if (action === 'open-settings') {
    const report = await openWindowsDefaultAppsSettings();
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.ok ? 0 : 1);
  } else if (action === 'status') {
    const status = await getWindowsFileAssociationStatus();
    console.log(JSON.stringify(status, null, 2));
  } else {
    console.log('用法: node scripts/windows/associations-cli.mjs setup [--dsh-exe <path>] | remove | status | open-settings');
    try { console.log(fs.readFileSync(windowsAssociationStateFile(), 'utf8')); } catch { console.log('尚未安装 Windows 文件关联。'); }
  }
} catch (error) {
  console.error(error?.stack || error);
  process.exit(1);
}
