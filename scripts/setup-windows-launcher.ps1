$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoDir = Split-Path -Parent $scriptDir
$pngPath = Join-Path $repoDir 'frontend\public\icons\icon-192.png'
$icoPath = Join-Path $scriptDir 'dhyey-clinic.ico'
$vbsPath = Join-Path $scriptDir 'Dhyey Clinic.vbs'

# Convert PWA PNG logo to Windows .ico for the Desktop shortcut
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

# 1. Desktop shortcut: clicking Dhyey Clinic logo starts both servers automatically and opens the PWA window
$desktopDir = [Environment]::GetFolderPath('Desktop')
$desktopShortcut = $wsh.CreateShortcut((Join-Path $desktopDir 'Dhyey Clinic.lnk'))
$desktopShortcut.TargetPath = 'wscript.exe'
$desktopShortcut.Arguments = "`"$vbsPath`""
$desktopShortcut.WorkingDirectory = $repoDir
$desktopShortcut.Description = 'Start Dhyey Clinic Servers & Open App'
if (Test-Path $icoPath) {
  $desktopShortcut.IconLocation = $icoPath
}
$desktopShortcut.Save()

# 2. Windows Startup shortcut: silently ensures backend + frontend run in background at sign-in
$startupDir = [Environment]::GetFolderPath('Startup')
$startupShortcut = $wsh.CreateShortcut((Join-Path $startupDir 'Dhyey Clinic Servers.lnk'))
$startupShortcut.TargetPath = 'wscript.exe'
$startupShortcut.Arguments = "`"$vbsPath`" --no-open"
$startupShortcut.WorkingDirectory = $repoDir
$startupShortcut.Description = 'Auto-start Dhyey Clinic local servers in background'
if (Test-Path $icoPath) {
  $startupShortcut.IconLocation = $icoPath
}
$startupShortcut.Save()

Write-Host "[Setup Complete] Created Desktop shortcut 'Dhyey Clinic' and Startup server auto-starter."
