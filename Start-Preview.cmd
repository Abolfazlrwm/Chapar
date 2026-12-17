@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo This preview requires Node.js 24 from https://nodejs.org/
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo Installing pinned development dependencies in this folder...
  call npm.cmd ci --ignore-scripts --no-fund --no-audit
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
call npm.cmd run demo
if errorlevel 1 pause
