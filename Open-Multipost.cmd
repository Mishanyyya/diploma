@echo off
cd /d "%~dp0"
if exist "dist\desktop-runtime\electron.exe" (
  start "" "dist\desktop-runtime\electron.exe" "%~dp0desktop" %*
  exit /b
)
if not exist desktop\node_modules\.bin\electron.cmd (
  call npm.cmd --prefix desktop ci
  if errorlevel 1 exit /b 1
)
call desktop\node_modules\.bin\electron.cmd desktop %*
