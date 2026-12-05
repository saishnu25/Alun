@echo off
REM Builds helper\bin\SinusSensors.exe (self-contained, no .NET needed on the machine that runs it).
REM Needs the .NET 10 SDK (https://dotnet.microsoft.com/download) on the machine that BUILDS it.
cd /d "%~dp0"
where dotnet >nul 2>nul
if errorlevel 1 (
  echo .NET SDK not found. Install the .NET 10 SDK from https://dotnet.microsoft.com/download then run this again.
  if not "%1"=="nopause" pause
  exit /b 1
)
if exist bin rmdir /s /q bin
dotnet publish SinusSensors\SinusSensors.csproj -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -p:EnableCompressionInSingleFile=true -o bin
if errorlevel 1 (
  echo Build failed.
  if not "%1"=="nopause" pause
  exit /b 1
)
copy /y VERSION bin\VERSION >nul
copy /y ..\THIRD-PARTY-NOTICES.md bin\THIRD-PARTY-NOTICES.md >nul
xcopy /y /i /q ..\licenses bin\licenses >nul
echo.
echo Done: helper\bin\SinusSensors.exe
if not "%1"=="nopause" pause
