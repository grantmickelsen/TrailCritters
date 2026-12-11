@echo off
setlocal
cd /d "%~dp0"
set "BUNDLED=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
if exist "%BUNDLED%\node.exe" set "PATH=%BUNDLED%;%PATH%"
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||a==22&&b>=13?0:1)"
if errorlevel 1 (
  echo Install Node.js 22.13 or later.
  pause
  exit /b 1
)
if not exist node_modules\vite\bin\vite.js (
  call npm ci
  if errorlevel 1 goto failed
)
if not exist dist\index.html (
  call npm run build
  if errorlevel 1 goto failed
)
node node_modules\vite\bin\vite.js preview --host localhost --port 4173 --strictPort --open
if errorlevel 1 goto failed
exit /b 0
:failed
echo Check the output above. If port 4173 is busy, try http://localhost:4173/
pause
exit /b 1
