@echo off
title Mission Control Server
cd /d "%~dp0"

rem Don't double-start if something already owns port 3000.
rem /C: is REQUIRED: without it findstr splits the pattern on the space and
rem treats it as an OR-list, so ":3000 " also matches an IPv6 address that
rem merely CONTAINS the hextet 3000 (e.g. [fddb:ee5:df6d:1:982f:3000:a178:2e66]
rem listening on some unrelated port). That made this guard fire against a
rem stranger's socket and the server silently refused to start — no output,
rem because the exit is `exit /b`. Windows IPv6 privacy addresses rotate, so it
rem struck intermittently and looked like "Mission Control just didn't come up".
netstat -ano | findstr /C:":3000 " | findstr /C:"LISTENING" >nul
if %errorlevel%==0 exit /b

rem Agent CLIs the server spawns must be resolvable no matter what PATH this
rem process inherited (a boot-time PATH once missed the Claude native install
rem and the bridge showed offline). Prepend the known install dirs.
set "PATH=%USERPROFILE%\.local\bin;%APPDATA%\npm;%LOCALAPPDATA%\Programs\Ollama;%PATH%"

rem -H 127.0.0.1: never expose the dashboard (which can run commands) to the LAN
rem --log (the watchdog starts it this way, hidden): keep everything it prints in
rem data\server.log, so a crash leaves its reason behind. Over 5 MB, the old log
rem becomes server.log.1. Double-clicked (no --log), the output stays on screen.
rem The server is started with node directly, NOT through `npm start`. npm (Node/libuv) puts the
rem process it starts in a job object with KILL_ON_JOB_CLOSE, so npm dying took the server with it,
rem and one more Node process could fail. Note: a crash still leaves no Windows Error Reporting
rem entry or dump: libuv calls SetErrorMode(SEM_NOGPFAULTERRORBOX) in every Node process. Six
rem silent deaths (exit 0xC0000409) 2026-11-14..26 are why; see AGENTS.md rule 41.
set "NEXT_BIN=%~dp0node_modules\next\dist\bin\next"
if /i not "%~1"=="--log" (
  node "%NEXT_BIN%" start -H 127.0.0.1
  exit /b
)
if not exist "data" mkdir "data"
if exist "data\server.log" for %%F in ("data\server.log") do if %%~zF GTR 5242880 move /y "data\server.log" "data\server.log.1" >nul
echo.>> "data\server.log"
echo ===== %date% %time% server.cmd: starting =====>> "data\server.log"
node "%NEXT_BIN%" start -H 127.0.0.1 >> "data\server.log" 2>&1
set "MC_CODE=%errorlevel%"
echo ===== %date% %time% server.cmd: server ended, exit code %MC_CODE% =====>> "data\server.log"
rem Rule 298: don't wait for the watchdog's next round (up to 5 minutes): ask it to look now. It decides, as always:
rem nothing during an update, a build or a pause, and nothing when the server is up again. Code -1 is Stop-Process: an
rem update, stop.cmd or update.cmd, which start it themselves, so it gets a minute. data\server.steady is written by a
rem server that has run for two minutes: one that dies at once is left to the 5-minute round, or it would go on for ever.
rem ONLY ADD LINES BELOW THE "node" LINE ABOVE: cmd.exe reads this file while it runs, by position.
if not exist "data\server.steady" exit /b
del "data\server.steady" >nul 2>&1
if "%MC_CODE%"=="-1" ("%SystemRoot%\System32\ping.exe" -n 61 127.0.0.1 >nul) else ("%SystemRoot%\System32\ping.exe" -n 4 127.0.0.1 >nul)
"%SystemRoot%\System32\schtasks.exe" /run /tn "Mission Control Watchdog" >nul 2>&1
