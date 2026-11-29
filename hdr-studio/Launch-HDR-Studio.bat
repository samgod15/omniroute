@echo off
title HDR Studio launcher
color 0b

echo ======================================================
echo    Starting HDR Studio (backend :8000, frontend :3001)
echo ======================================================
echo.

set "HDR=%~dp0"
set "HDR=%HDR:~0,-1%"

if not exist "%HDR%\backend\.venv\Scripts\python.exe" (
    color 0c
    echo [ERROR] Backend virtualenv missing. Run the README setup first:
    echo         cd hdr-studio\backend ^&^& python -m venv .venv
    echo         .venv\Scripts\python -m pip install -r requirements.txt
    pause
    exit /b 1
)

where npm >nul 2>nul
if %errorlevel% neq 0 (
    color 0c
    echo [ERROR] npm not found in PATH. Install Node.js from https://nodejs.org/
    pause
    exit /b 1
)

:: Backend: listen on all interfaces so the tailnet hostname works; allow the frontend origins
:: Quoted set ("VAR=value") so no trailing space ends up in the value (a bare
:: "set VAR=value && ..." keeps the space before && and breaks the URLs).
start "HDR Studio backend" cmd /k "cd /d "%HDR%\backend" && set "HDR_ALLOW_ORIGINS=http://localhost:3001,http://127.0.0.1:3001,http://sampc:3001" && .venv\Scripts\python.exe -m uvicorn app:app --host 0.0.0.0 --port 8000"

:: Frontend: browser calls the backend by hostname, so bake that in
start "HDR Studio frontend" cmd /k "cd /d "%HDR%\frontend" && set "NEXT_PUBLIC_API_BASE=http://sampc:8000" && npm run dev -- -H 0.0.0.0"

:: Give Next.js a few seconds to start, then open the studio
timeout /t 8 /nobreak >nul
start "" http://localhost:3001

echo Both servers are running in their own windows. Close those windows to stop them.
echo.
pause
