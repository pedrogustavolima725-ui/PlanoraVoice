# PlanoraVoice - installs VB-CABLE (VB-Audio Software, donationware) if missing.
# Downloads the official driver pack from vb-audio.com and opens VB-Audio's own
# installer (visible, never silent: the user sees it is VB-Audio's product).
#   install-vbcable.ps1 [-CheckOnly] [-DownloadOnly]
#   -> {"status":"already"|"missing"|"downloaded"|"installed"|"cancelled"|"failed","message":code}
# -DownloadOnly downloads and unpacks the pack without installing (used by CI).
# Keep this file ASCII-only (Windows PowerShell 5.1 reads it as ANSI).
param([switch]$CheckOnly, [switch]$DownloadOnly)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

function Write-Result([string]$Status, [string]$Message) {
  Write-Output (ConvertTo-Json -InputObject ([pscustomobject]@{ status = $Status; message = $Message }) -Compress)
}

function Test-VBCable {
  $devices = Get-CimInstance -ClassName Win32_SoundDevice -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like '*VB-Audio*' -or $_.Manufacturer -like '*VB-Audio*' }
  return [bool]$devices
}

try {
  if (-not $DownloadOnly -and (Test-VBCable)) { Write-Result 'already' ''; exit 0 }
  if ($CheckOnly) { Write-Result 'missing' ''; exit 0 }

  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $ProgressPreference = 'SilentlyContinue'

  $work = Join-Path $env:TEMP 'PlanoraVoice-VBCable'
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  New-Item -ItemType Directory -Path $work | Out-Null

  # Newest pack listed on the official page first, then known packs.
  $urls = New-Object System.Collections.Generic.List[string]
  try {
    $page = Invoke-WebRequest -UseBasicParsing -Uri 'https://vb-audio.com/Cable/' -TimeoutSec 30
    $packs = [regex]::Matches($page.Content, 'VBCABLE_Driver_Pack(\d+)\.zip') |
      ForEach-Object { [int]$_.Groups[1].Value } | Sort-Object -Descending -Unique
    foreach ($n in $packs) { $urls.Add("https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack$n.zip") }
  }
  catch { }
  foreach ($n in 45, 43) {
    $u = "https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack$n.zip"
    if (-not $urls.Contains($u)) { $urls.Add($u) }
  }

  $zip = Join-Path $work 'vbcable.zip'
  $downloaded = $false
  foreach ($u in $urls) {
    try {
      Invoke-WebRequest -UseBasicParsing -Uri $u -OutFile $zip -TimeoutSec 120
      $downloaded = $true
      break
    }
    catch { }
  }
  if (-not $downloaded) { Write-Result 'failed' 'download_failed'; exit 1 }

  Expand-Archive -Path $zip -DestinationPath $work -Force

  $names = @('VBCABLE_Setup_x64.exe', 'VBCABLE_Setup.exe')
  if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $names = @('*arm64*.exe') + $names }
  elseif (-not [Environment]::Is64BitOperatingSystem) { $names = @('VBCABLE_Setup.exe') }
  $setup = $null
  foreach ($name in $names) {
    $setup = Get-ChildItem -Path $work -Recurse -Filter $name | Select-Object -First 1
    if ($setup) { break }
  }
  if (-not $setup) { Write-Result 'failed' 'setup_not_found'; exit 1 }
  if ($DownloadOnly) { Write-Result 'downloaded' $setup.Name; exit 0 }

  try {
    Start-Process -FilePath $setup.FullName -WorkingDirectory $setup.DirectoryName -Verb RunAs -Wait
  }
  catch {
    # The user answered "No" to the Windows permission prompt.
    Write-Result 'cancelled' 'uac_declined'
    exit 0
  }

  Start-Sleep -Seconds 2
  if (Test-VBCable) { Write-Result 'installed' '' } else { Write-Result 'cancelled' 'not_installed' }
  exit 0
}
catch {
  Write-Result 'failed' $_.Exception.Message
  exit 1
}
