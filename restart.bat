@echo off
setlocal
title EchoLogic restart
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo [EchoLogic] Node.js was not found on PATH. Install Node.js 24 or newer, then try again.
  if not defined ECHOLOGIC_NO_PAUSE pause
  exit /b 1
)
node "%~dp0tools\ops\echologic-ops.mjs" restart %*
set "ECHOLOGIC_EXIT=%ERRORLEVEL%"
if not defined ECHOLOGIC_NO_PAUSE pause
exit /b %ECHOLOGIC_EXIT%
