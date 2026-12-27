param(
  [string]$DshExe = '',
  [string]$RepoRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'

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
$launcher = Join-Path $PSScriptRoot 'file-open-launcher.ps1'
$iconPath = Join-Path $RepoRoot 'assets\icon.ico'
$iconSpec = '"' + $iconPath + '",0'

New-Item -ItemType Directory -Path $stateDir -Force | Out-Null

if ($Remove) {
  . (Join-Path $PSScriptRoot 'SFTA.ps1')
  foreach ($ext in $supported.Keys) {
    try {
      $choice = Get-ItemProperty -LiteralPath ("HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext\UserChoice") -ErrorAction SilentlyContinue
      if ($choice -and $choice.ProgId -eq $supported[$ext]) {
        Remove-FTA -ProgId $supported[$ext] -Extension $ext -ErrorAction SilentlyContinue
      }
    } catch { Write-Warning ("remove " + $ext + ": " + $_.Exception.Message) }
  }
  Write-Output 'DSH-PDF-STUDIO-ASSOC-REMOVED'
  exit 0
}

if (-not $DshExe -or -not (Test-Path -LiteralPath $DshExe)) { throw '找不到 DeepSeek Harness 可执行文件。' }
if (-not (Test-Path -LiteralPath $launcher)) { throw '找不到文件打开队列脚本。' }
$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $powerShell)) { throw '找不到 Windows PowerShell。' }
$command = '"' + $powerShell + '" -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $launcher + '" "%1"'

# Remember the pre-install choices once, in case the user wants to undo this.
if (-not (Test-Path -LiteralPath $backupFile)) {
  $backup = @{}
  foreach ($ext in $supported.Keys) {
    try {
      $choice = Get-ItemProperty -LiteralPath ("HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext\UserChoice") -ErrorAction SilentlyContinue
      if ($choice -and $choice.ProgId) { $backup[$ext] = $choice.ProgId }
      else { $backup[$ext] = $null }
    } catch { $backup[$ext] = $null }
  }
  $backup | ConvertTo-Json | Set-Content -LiteralPath $backupFile -Encoding UTF8
}

$config = [ordered]@{ version = 1; dshExe = $DshExe; queueDir = $queueDir }
$config | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stateDir 'launcher-config.json') -Encoding UTF8

function Set-OurProgId([string]$prog, [string]$label) {
  $base = "HKCU:\Software\Classes\$prog"
  New-Item -Path "$base\DefaultIcon" -Force | Out-Null
  New-Item -Path "$base\shell\open\command" -Force | Out-Null
  Set-Item -LiteralPath $base -Value $label
  Set-ItemProperty -LiteralPath $base -Name 'FriendlyTypeName' -Value $label
  Set-Item -LiteralPath "$base\DefaultIcon" -Value $iconSpec
  Set-Item -LiteralPath "$base\shell\open\command" -Value $command
}
Set-OurProgId 'DshPdfStudio.PDFDocument' '文献知识库 PDF 文档'
Set-OurProgId 'DshPdfStudio.CitationFile' '文献知识库引文文献'

foreach ($ext in $supported.Keys) {
  $prog = $supported[$ext]
  $openWith = "HKCU:\Software\Classes\$ext\OpenWithProgids"
  New-Item -Path $openWith -Force | Out-Null
  New-ItemProperty -LiteralPath $openWith -Name $prog -Value '' -PropertyType String -Force | Out-Null
}

. (Join-Path $PSScriptRoot 'SFTA.ps1')
foreach ($ext in $supported.Keys) {
  $prog = $supported[$ext]
  Set-FTA -ProgId $prog -Extension $ext -Icon $iconSpec
  $check = Get-FTA -Extension $ext
  if ($check -ne $prog) { throw ("Windows 未接受 " + $ext + " 的默认关联（当前为 " + $check + "）。") }
}

Write-Output 'DSH-PDF-STUDIO-ASSOC-OK'
