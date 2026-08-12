@echo off
setlocal
cd /d "%~dp0"

echo Starting Job-Pulse...
echo.
pnpm run dev

echo.
echo Job-Pulse has stopped.
pause
