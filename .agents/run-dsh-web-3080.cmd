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
  echo Window stays open so you can read the error above.
  pause
  exit /b %ERR%
)
echo OK. Server is running in background on port 3080.
echo Closing automatically in 3 seconds - press any key to close now.
timeout /t 3 >nul 2>&1
exit /b 0
