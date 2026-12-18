@echo off
title Attendance and Mess Manager
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install it from https://nodejs.org and run this again.
  pause
  exit /b 1
)

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo Please put your PostgreSQL password in the .env file, save it, then close Notepad.
  notepad ".env"
)

if not exist "node_modules" (
  echo Installing packages, please wait...
  call npm install --omit=dev
  if errorlevel 1 goto failed
)

call npm run db:init --silent
if errorlevel 1 goto failed

echo.
echo App is starting. Keep this window open. Close it to stop the app.
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000"
node src\server.js
goto end

:failed
echo.
echo Something went wrong. Check the message above and the .env file.

:end
pause
