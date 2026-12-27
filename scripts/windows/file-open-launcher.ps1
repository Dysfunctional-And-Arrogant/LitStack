param(
  [Parameter(Mandatory = $true)]
  [string]$Path
)

# This script is launched by the Windows file association registered by the
# plugin. It only puts a tiny path-only request in the local queue, then wakes
# DeepSeek Harness. The DSH client claims the request and opens the file.
$ErrorActionPreference = 'Stop'

try {
  $configFile = Join-Path $env:LOCALAPPDATA 'DSH-PDF-Studio\launcher-config.json'
  if (-not (Test-Path -LiteralPath $configFile)) { exit 2 }
  $config = Get-Content -LiteralPath $configFile -Raw -Encoding UTF8 | ConvertFrom-Json
  $full = [IO.Path]::GetFullPath($Path)
  if (-not [IO.File]::Exists($full)) { exit 3 }

  $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
  $citation = @('.ris', '.nbib', '.nb', '.bib', '.enw', '.ciw', '.isi')
  if ($ext -eq '.pdf') { $kind = 'pdf' }
  elseif ($citation -contains $ext) { $kind = 'citation' }
  else { exit 4 }

  $queueDir = $config.queueDir
  if (-not $queueDir) { $queueDir = Join-Path $env:LOCALAPPDATA 'DSH-PDF-Studio\open-queue' }
  [IO.Directory]::CreateDirectory($queueDir) | Out-Null

  $id = [guid]::NewGuid().ToString()
  $stamp = [DateTime]::UtcNow.Ticks.ToString('D16')
  $record = [ordered]@{
    v = 1
    id = $id
    path = $full
    name = [IO.Path]::GetFileName($full)
    kind = $kind
    queuedAt = [DateTime]::UtcNow.ToString('o')
  } | ConvertTo-Json -Compress
  $file = Join-Path $queueDir ($stamp + '-' + $id + '.json')
  [IO.File]::WriteAllText($file, $record, (New-Object System.Text.UTF8Encoding($false)))

  # A second launch of the single-instance DSH executable focuses its window;
  # a first launch starts it and the client poller picks the queued file.
  if ($config.dshExe -and (Test-Path -LiteralPath $config.dshExe)) {
    Start-Process -FilePath $config.dshExe | Out-Null
  }
} catch {
  try {
    $logDir = Join-Path $env:LOCALAPPDATA 'DSH-PDF-Studio'
    [IO.Directory]::CreateDirectory($logDir) | Out-Null
    Add-Content -LiteralPath (Join-Path $logDir 'launcher-errors.log') -Value ((Get-Date).ToString('o') + ' ' + $_.Exception.Message) -Encoding UTF8
  } catch {}
  exit 5
}
exit 0
