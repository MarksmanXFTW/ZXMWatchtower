@echo off
rem Watchtower by marksmanx
rem Starts Watchtower. The first time, it also downloads its parts and builds the pages.
setlocal
cd /d "%~dp0"
title Watchtower
where node >nul 2>nul
if errorlevel 1 if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
node -e "process.exit(+process.versions.node.split(String.fromCharCode(46))[0]>=26?0:1)" >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Watchtower needs Node.js 26 or newer: https://nodejs.org
  echo.
  if not defined WT_NO_PAUSE pause
  exit /b 1
)
if not exist packages\web\dist\index.html goto full
if not exist resource\watchtower\nui\index.html goto full
if exist node_modules\fastify goto run
echo   First start: getting the parts Watchtower needs...
call npm ci --omit=dev --ignore-scripts --no-audit --no-fund || goto failed
goto run
:full
echo   Building the pages...
call npm ci --no-audit --no-fund || goto failed
call npm run build || goto failed
:run
set WT_LAUNCHER=1
node packages\daemon\src\main.ts %*
if "%errorlevel%"=="75" goto update
if errorlevel 1 goto failed
exit /b 0
:update
rem One block: cmd reads it whole, because the update also replaces this file.
(
  node packages\daemon\src\apply-update.ts
  call .\start.cmd %*
  exit /b
)
:failed
echo.
echo   Watchtower stopped because of a problem. The reason is written above.
if not defined WT_NO_PAUSE pause
exit /b 1
