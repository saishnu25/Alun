@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install the LTS version from https://nodejs.org then run this again.
  pause
  exit /b 1
)
set REBUILD=0
if exist "helper\bin\SinusSensors.exe" (
  fc /b "helper\VERSION" "helper\bin\VERSION" >nul 2>nul
  if errorlevel 1 set REBUILD=1
)
if not exist "helper\bin\SinusSensors.exe" set REBUILD=1
if "%REBUILD%"=="1" (
  where dotnet >nul 2>nul
  if not errorlevel 1 (
    echo Building the built-in sensor helper ^(first run only^)...
    call helper\build-helper.bat nopause
  ) else (
    echo .NET SDK not found - skipping the sensor helper. Sinus will still run.
  )
)
echo Checking packages ^(first run takes a minute^)...
call npm install --no-audit --no-fund --loglevel=error
call npm start
