@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Google Play Search Tool
where node >nul 2>&1
if errorlevel 1 goto missing_node
where npm >nul 2>&1
if errorlevel 1 goto missing_node
node -e "const [a,b]=process.versions.node.split('.').map(Number); if(a<22 || (a===22 && b<12)) process.exit(1)"
if errorlevel 1 goto missing_node
node --input-type=module -e "await Promise.all(['@mradex77/google-play-scraper','exceljs','sharp'].map(x=>import(x)))" >nul 2>&1
if not errorlevel 1 goto launch
echo Installing dependencies. Internet connection required...
call npm install --no-audit --no-fund
if errorlevel 1 goto install_failed
:launch
node server.mjs --open
if errorlevel 1 goto failed
echo.
pause
exit /b 0
:missing_node
echo Node.js 22.12 or newer and npm are required.
echo Install from https://nodejs.org/ and run this file again.
goto failed
:install_failed
echo Dependency installation failed. Check the error above and your Internet connection.
:failed
echo.
pause
exit /b 1
