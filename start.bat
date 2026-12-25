@echo off
cd /d "%~dp0"
echo Starting Xiao Gui...
set "NODE_EXE=node"
where node >nul 2>nul
if not errorlevel 1 goto run
if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" (
  set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
  goto run
)
echo Node.js was not found. Install Node.js 22 or newer, then try again.
pause
exit /b 1
:run
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:4173'"
"%NODE_EXE%" server.mjs
pause
