param(
  [string]$DshExe = '',
  [string]$RepoRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [switch]$Remove,
  [switch]$Status,
  [switch]$OpenSettings,
  [string]$SettingsUri = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$OutputEncoding = [Console]::OutputEncoding

# Windows 10/11 per-user registration. This script deliberately does NOT write
# UserChoice / UserChoiceLatest or try to calculate the protected hash.
# Windows owns those keys: we only advertise LitStack as an available handler
# and let the Settings app / Open With dialog record the user's decision.
$RegisteredApplication = 'LitStack.LiteratureKnowledgeBase'
$CapabilitiesRelative = 'Software\LitStack\Capabilities'
$CapabilitiesKey = 'HKCU:\' + $CapabilitiesRelative
$RegisteredApplicationsKey = 'HKCU:\Software\RegisteredApplications'
$FriendlyName = 'LitStack 文献栈'
$ApplicationDescription = 'LitStack 文献栈：在 DeepSeek Harness 中管理本地 PDF、Markdown 笔记与引文的文献知识库。'
$supported = [ordered]@{
  '.pdf'  = 'DshPdfStudio.PDFDocument'
  '.ris'  = 'DshPdfStudio.CitationFile'
  '.nbib' = 'DshPdfStudio.CitationFile'
  '.nb'   = 'DshPdfStudio.CitationFile'
  '.bib'  = 'DshPdfStudio.CitationFile'
  '.enw'  = 'DshPdfStudio.CitationFile'
  '.ciw'  = 'DshPdfStudio.CitationFile'
  '.isi'  = 'DshPdfStudio.CitationFile'
}
$stateDir = Join-Path $env:LOCALAPPDATA 'DSH-PDF-Studio'
$backupFile = Join-Path $stateDir 'association-backup.json'
$queueDir = Join-Path $stateDir 'open-queue'
$configFile = Join-Path $stateDir 'launcher-config.json'
$launcher = Join-Path $PSScriptRoot 'file-open-launcher.ps1'
$iconPath = Join-Path $RepoRoot 'assets\icon.ico'
$iconSpec = '"' + $iconPath + '",0'

function Get-EffectiveProgId([string]$Extension) {
  # AssocQueryString reads the effective association, including Windows 10/11
  # UserChoiceLatest; reading the old UserChoice value would miss new Windows.
  if (-not ('LitStack.AssocQuery' -as [type])) {
    Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
namespace LitStack {
  public static class AssocQuery {
    [DllImport("shlwapi.dll", CharSet=CharSet.Unicode)]
    public static extern int AssocQueryString(int flags, int str, string assoc, string extra, StringBuilder outBuffer, ref uint outSize);
  }
}
"@
  }
  $buffer = New-Object System.Text.StringBuilder 1024
  [uint32]$size = 1024
  $hr = [LitStack.AssocQuery]::AssocQueryString(0, 20, $Extension, $null, $buffer, [ref]$size)
  if ($hr -eq 0) { return $buffer.ToString() }
  return $null
}

if ($Status) {
  $defaults = [ordered]@{}
  foreach ($ext in $supported.Keys) { $defaults[$ext] = Get-EffectiveProgId $ext }
  $regValue = $null
  try {
    $registered = Get-ItemProperty -LiteralPath $RegisteredApplicationsKey -ErrorAction SilentlyContinue
    if ($registered) { $regValue = $registered.$RegisteredApplication }
  } catch { }
  $appName = $null
  try {
    $cap = Get-ItemProperty -LiteralPath $CapabilitiesKey -ErrorAction SilentlyContinue
    if ($cap) { $appName = $cap.ApplicationName }
  } catch { }
  $out = [ordered]@{
    ok = $true
    platform = 'win32'
    windowsBuild = [Environment]::OSVersion.Version.Build
    registeredApplication = $RegisteredApplication
    capabilitiesRegistered = [bool](Test-Path -LiteralPath $CapabilitiesKey)
    registeredValue = $regValue
    applicationName = $appName
    friendlyName = $FriendlyName
    defaults = $defaults
  }
  $out | ConvertTo-Json -Depth 5 -Compress
  exit 0
}

if ($OpenSettings) {
  if (-not $SettingsUri) {
    $build = [Environment]::OSVersion.Version.Build
    if ($build -ge 22000) {
      $SettingsUri = 'ms-settings:defaultapps?registeredAppUser=' + [Uri]::EscapeDataString($RegisteredApplication)
    } else {
      $SettingsUri = 'ms-settings:defaultapps'
    }
  }
  Start-Process -FilePath $SettingsUri | Out-Null
  Write-Output ('DSH-PDF-STUDIO-SETTINGS-OK ' + $SettingsUri)
  exit 0
}

New-Item -ItemType Directory -Path $stateDir -Force | Out-Null

if ($Remove) {
  # Remove only LitStack's advertisement and own ProgIDs. Never reset or forge
  # the user's effective default; Windows Settings remains the source of truth.
  try { Remove-ItemProperty -LiteralPath $RegisteredApplicationsKey -Name $RegisteredApplication -ErrorAction SilentlyContinue } catch { }
  try { if (Test-Path -LiteralPath $CapabilitiesKey) { Remove-Item -LiteralPath $CapabilitiesKey -Recurse -Force } } catch { }
  foreach ($ext in $supported.Keys) {
    $prog = $supported[$ext]
    try {
      $openWith = "HKCU:\Software\Classes\$ext\OpenWithProgids"
      if (Test-Path -LiteralPath $openWith) { Remove-ItemProperty -LiteralPath $openWith -Name $prog -ErrorAction SilentlyContinue }
    } catch { }
  }
  foreach ($prog in @('DshPdfStudio.PDFDocument', 'DshPdfStudio.CitationFile')) {
    try { if (Test-Path -LiteralPath "HKCU:\Software\Classes\$prog") { Remove-Item -LiteralPath "HKCU:\Software\Classes\$prog" -Recurse -Force } } catch { }
  }
  Write-Output 'DSH-PDF-STUDIO-ASSOC-REMOVED'
  exit 0
}

if (-not $DshExe -or -not (Test-Path -LiteralPath $DshExe)) { throw '找不到 DeepSeek Harness 可执行文件。' }
if (-not (Test-Path -LiteralPath $launcher)) { throw '找不到文件打开队列脚本。' }
$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $powerShell)) { throw '找不到 Windows PowerShell。' }
$command = '"' + $powerShell + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $launcher + '" "%1"'

# Keep the pre-existing backup for compatibility with older releases. This
# script intentionally does not switch any existing default association.
if (-not (Test-Path -LiteralPath $backupFile)) {
  $backup = @{}
  foreach ($ext in $supported.Keys) {
    try { $backup[$ext] = Get-EffectiveProgId $ext } catch { $backup[$ext] = $null }
  }
  $backup | ConvertTo-Json | Set-Content -LiteralPath $backupFile -Encoding UTF8
}

$config = [ordered]@{ version = 2; dshExe = $DshExe; queueDir = $queueDir }
$config | ConvertTo-Json | Set-Content -LiteralPath $configFile -Encoding UTF8

function Set-OurProgId([string]$prog, [string]$label) {
  $base = "HKCU:\Software\Classes\$prog"
  New-Item -Path "$base\DefaultIcon" -Force | Out-Null
  New-Item -Path "$base\shell\open\command" -Force | Out-Null
  Set-Item -LiteralPath $base -Value $label
  Set-ItemProperty -LiteralPath $base -Name 'FriendlyTypeName' -Value $label
  Set-Item -LiteralPath "$base\DefaultIcon" -Value $iconSpec
  # The default value of shell\open is the name shown by the Open With dialog
  # and by Windows Settings for this handler.
  Set-Item -LiteralPath "$base\shell\open" -Value $FriendlyName
  New-ItemProperty -LiteralPath "$base\shell\open" -Name 'FriendlyAppName' -Value $FriendlyName -PropertyType String -Force | Out-Null
  Set-Item -LiteralPath "$base\shell\open\command" -Value $command
}
Set-OurProgId 'DshPdfStudio.PDFDocument' 'LitStack 文献栈 PDF 文档'
Set-OurProgId 'DshPdfStudio.CitationFile' 'LitStack 文献栈引文文件'

# Advertise candidates only. Do not write FileExts\<ext>\UserChoice or
# UserChoiceLatest — the user chooses in Windows Settings / Open With.
foreach ($ext in $supported.Keys) {
  $prog = $supported[$ext]
  $openWith = "HKCU:\Software\Classes\$ext\OpenWithProgids"
  New-Item -Path $openWith -Force | Out-Null
  New-ItemProperty -LiteralPath $openWith -Name $prog -Value '' -PropertyType String -Force | Out-Null
}

# Windows 10/11 application registration (Settings → Apps → Default apps).
New-Item -Path "$CapabilitiesKey\FileAssociations" -Force | Out-Null
Set-ItemProperty -LiteralPath $CapabilitiesKey -Name 'ApplicationName' -Value $FriendlyName
Set-ItemProperty -LiteralPath $CapabilitiesKey -Name 'ApplicationDescription' -Value $ApplicationDescription
Set-ItemProperty -LiteralPath $CapabilitiesKey -Name 'ApplicationIcon' -Value $iconSpec
foreach ($ext in $supported.Keys) {
  Set-ItemProperty -LiteralPath "$CapabilitiesKey\FileAssociations" -Name $ext -Value $supported[$ext]
}
New-Item -Path $RegisteredApplicationsKey -Force | Out-Null
New-ItemProperty -LiteralPath $RegisteredApplicationsKey -Name $RegisteredApplication -Value $CapabilitiesRelative -PropertyType String -Force | Out-Null

Write-Output 'DSH-PDF-STUDIO-ASSOC-OK'
