@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo First run: installing Playwright and Chromium...
  call npm run setup
)
if not exist config\settings.json copy config\settings.example.json config\settings.json
start "" http://localhost:4545
node dashboard\server.js
