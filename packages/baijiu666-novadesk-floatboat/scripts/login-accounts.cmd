@echo off
setlocal EnableExtensions
chcp 65001 >nul 2>nul

set "HERE=%~dp0"
pushd "%HERE%.." >nul 2>nul
if errorlevel 1 (
  echo [x] Cannot enter plugin folder.
  pause
  exit /b 1
)

if not exist "package.json" (
  echo [x] package.json not found - this .cmd must stay inside the plugin folder.
  pause
  exit /b 1
)

set "NODE="
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE set "NODE=%%I"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE (
  echo [x] Node.js not found. Install Node 22 or 24 from https://nodejs.org/ and run again.
  pause
  exit /b 1
)

if not exist "node_modules\@7mind.io\sqlcipher-wasm" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo [!] npm not found. If the script complains about missing modules, run "npm install" manually.
  ) else (
    echo [i] First run: installing dependencies...
    call npm install --omit=dev
  )
)

set "OUT=%USERPROFILE%\Desktop\accounts.jsonl"
if not exist "%USERPROFILE%\Desktop" set "OUT=%CD%\accounts.jsonl"

echo.
echo   Output file : %OUT%
echo   Tip         : one window at a time, finish login, next one opens automatically.
echo   Stop        : close the window or press Ctrl+C. Accounts already saved are kept.
echo.

"%NODE%" "%HERE%login-accounts.mjs" --out "%OUT%" %*

echo.
echo Done. Press any key to open the folder...
pause >nul
if exist "%OUT%" (
  start "" explorer.exe /select,"%OUT%"
) else (
  start "" explorer.exe "%CD%"
)
popd
endlocal
