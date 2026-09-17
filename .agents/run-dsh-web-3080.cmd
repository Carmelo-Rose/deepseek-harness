@echo off
setlocal
cd /d D:\hyk_sort\apps\deepseek-harness
title dsh web 3080
echo.
echo === dsh web 3080: prepare + restart ===
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restart-dsh-web-3080.ps1"
set ERR=%ERRORLEVEL%
echo.
if %ERR% neq 0 (
  echo FAILED with exit code %ERR%.
  pause
  exit /b %ERR%
)
echo OK. Window can be closed; server keeps running in background.
pause
