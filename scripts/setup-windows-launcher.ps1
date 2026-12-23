$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoDir = Split-Path -Parent $scriptDir
$pngPath = Join-Path $repoDir 'frontend\public\icons\icon-192.png'
$icoPath = Join-Path $scriptDir 'dhyey-clinic.ico'
$vbsPath = Join-Path $scriptDir 'Dhyey Clinic.vbs'
$batPath = Join-Path $scriptDir 'start-medicure-pwa.bat'
$pwaTargetPath = Join-Path $scriptDir 'pwa-target.json'

# Convert PWA PNG logo to Windows .ico for the Desktop & Start Menu shortcuts
Add-Type -AssemblyName System.Drawing
if (Test-Path $pngPath) {
  $srcImg = [System.Drawing.Image]::FromFile($pngPath)
  $bmp = New-Object System.Drawing.Bitmap($srcImg, 128, 128)
  $msImg = New-Object System.IO.MemoryStream
  $bmp.Save($msImg, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngBytes = $msImg.ToArray()

  $fs = [System.IO.File]::Open($icoPath, [System.IO.FileMode]::Create)
  $bw = New-Object System.IO.BinaryWriter($fs)
  $bw.Write([uint16]0)      # Reserved
  $bw.Write([uint16]1)      # Type: Icon
  $bw.Write([uint16]1)      # Image count
  $bw.Write([byte]128)      # Width
  $bw.Write([byte]128)      # Height
  $bw.Write([byte]0)        # Palette
  $bw.Write([byte]0)        # Reserved
  $bw.Write([uint16]1)      # Color planes
  $bw.Write([uint16]32)     # Bits per pixel
  $bw.Write([uint32]$pngBytes.Length)
  $bw.Write([uint32]22)     # Offset of PNG data
  $bw.Write($pngBytes)
  $bw.Close()
  $fs.Close()
  $msImg.Dispose()
  $bmp.Dispose()
  $srcImg.Dispose()
}

$wsh = New-Object -ComObject WScript.Shell
$desktopDir = [Environment]::GetFolderPath('Desktop')
if (-not $desktopDir -and $env:USERPROFILE) { $desktopDir = Join-Path $env:USERPROFILE 'Desktop' }
$startProgramsDir = [Environment]::GetFolderPath('Programs')
if (-not $startProgramsDir -and $env:APPDATA) { $startProgramsDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs' }
$chromeAppsDir = if ($startProgramsDir) { Join-Path $startProgramsDir 'Chrome Apps' } else { '' }
$edgeAppsDir = if ($startProgramsDir) { Join-Path $startProgramsDir 'Edge Apps' } else { '' }

$candidateShortcutPaths = @(
  $(if ($desktopDir) { Join-Path $desktopDir 'Medicure.lnk' }),
  $(if ($chromeAppsDir) { Join-Path $chromeAppsDir 'Medicure.lnk' }),
  $(if ($edgeAppsDir) { Join-Path $edgeAppsDir 'Medicure.lnk' })
) | Where-Object { $_ }

# Capture installed Chrome/Edge PWA proxy target (--app-id=...) before rebinding shortcuts to our batch launcher
foreach ($lnkPath in $candidateShortcutPaths) {
  if (Test-Path $lnkPath) {
    try {
      $existing = $wsh.CreateShortcut($lnkPath)
      if ($existing.TargetPath -match '(chrome_proxy|msedge_proxy)\.exe$' -and $existing.Arguments -match '--app-id=') {
        $payload = @{
          proxyExe  = $existing.TargetPath
          arguments = $existing.Arguments.Trim()
        } | ConvertTo-Json
        [System.IO.File]::WriteAllText($pwaTargetPath, $payload, [System.Text.Encoding]::UTF8)
        Write-Host "[PWA Detected] Saved installed browser PWA target from $lnkPath"
        break
      }
    } catch {
      # Continue scanning other shortcuts
    }
  }
}

$bindLauncherShortcut = {
  param([string]$ShortcutPath, [string]$ExtraArgs, [string]$Description)
  $parentDir = Split-Path -Parent $ShortcutPath
  if (-not (Test-Path $parentDir)) { return }
  $sc = $wsh.CreateShortcut($ShortcutPath)
  $sc.TargetPath = 'wscript.exe'
  if ($ExtraArgs) {
    $sc.Arguments = "`"$vbsPath`" $ExtraArgs"
  } else {
    $sc.Arguments = "`"$vbsPath`""
  }
  $sc.WorkingDirectory = $repoDir
  $sc.Description = $Description
  if (Test-Path $icoPath) {
    $sc.IconLocation = $icoPath
  }
  $sc.Save()
}

# 1. Rebind Desktop 'Medicure.lnk' (always ensure it exists) & installed Chrome/Edge Apps shortcuts to execute our batch file
if ($desktopDir) {
  & $bindLauncherShortcut (Join-Path $desktopDir 'Medicure.lnk') '' 'Start Medicure Servers (Batch) & Open PWA'
}
foreach ($appDir in @($chromeAppsDir, $edgeAppsDir)) {
  if ($appDir) {
    $appShortcut = Join-Path $appDir 'Medicure.lnk'
    if (Test-Path $appShortcut) {
      & $bindLauncherShortcut $appShortcut '' 'Start Medicure Servers (Batch) & Open PWA'
    }
  }
}

# 2. Startup shortcut: silently runs batch launcher with --no-open at Windows sign-in
$startupDir = [Environment]::GetFolderPath('Startup')
if (-not $startupDir -and $startProgramsDir) { $startupDir = Join-Path $startProgramsDir 'Startup' }
if ($startupDir) {
  & $bindLauncherShortcut (Join-Path $startupDir 'Medicure Servers.lnk') '--no-open' 'Auto-start Medicure local servers in background'

  # Clean up legacy Dhyey Clinic startup shortcut if present
  $legacyStartup = Join-Path $startupDir 'Dhyey Clinic Servers.lnk'
  if (Test-Path $legacyStartup) {
    Remove-Item -Path $legacyStartup -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "[Setup Complete] Batch file: $batPath"
Write-Host "[Setup Complete] Bound Medicure PWA shortcuts & Startup auto-starter to execute start-medicure-pwa.bat."
