@echo off
cd /d "%~dp0"
set "PATH=%~dp0tools\node;%PATH%"
"%~dp0tools\node\node.exe" "%~dp0tools\wan-login.mjs"
if errorlevel 1 (
  echo.
  echo Login Wan non riuscito. Riprova con collega-wan.cmd
) else (
  echo.
  echo Wan collegato. Ora Jarvis puo' usare create.wan.video.
)
pause
