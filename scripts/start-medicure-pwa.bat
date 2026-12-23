@echo off
setlocal EnableExtensions

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "REPO_DIR=%%~fI"

cd /d "%REPO_DIR%"
if errorlevel 1 exit /b 1

where node >nul 2>nul
if errorlevel 1 (
  echo [Medicure] Node.js was not found in PATH. Please install Node.js v20+ and retry.
  exit /b 1
)

node "%SCRIPT_DIR%launch-clinic.mjs" %*
set "EXIT_CODE=%ERRORLEVEL%"

endlocal & exit /b %EXIT_CODE%
