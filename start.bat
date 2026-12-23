@echo off
setlocal EnableExtensions

rem Always use the development checkout when launched from the original folder.
set "PROJECT_DIR=%~dp0"
if exist "%~dp0tmp\development-work\backend\manage.py" set "PROJECT_DIR=%~dp0tmp\development-work\"
set "BACKEND_DIR=%PROJECT_DIR%backend"
set "DASHBOARD_DIR=%PROJECT_DIR%dashboard"
set "PYTHON_EXE=%BACKEND_DIR%\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" set "PYTHON_EXE=%~dp0backend\.venv\Scripts\python.exe"
if not exist "%PYTHON_EXE%" set "PYTHON_EXE=%PROJECT_DIR%..\..\backend\.venv\Scripts\python.exe"

if /I "%~1"=="--backend" goto run_backend
if /I "%~1"=="--dashboard" goto run_dashboard

title Local PPC Launcher
echo.
echo Starting Ledger Entry Automation - local development
echo Project: %PROJECT_DIR%
echo.

if not exist "%BACKEND_DIR%\manage.py" (
    echo ERROR: backend\manage.py was not found.
    goto failed
)
if not exist "%PYTHON_EXE%" (
    echo ERROR: The backend Python virtual environment was not found.
    echo Expected backend\.venv\Scripts\python.exe.
    goto failed
)
if not exist "%BACKEND_DIR%\.env" (
    echo ERROR: The development backend .env file is missing.
    echo Configure the local database before starting the application.
    goto failed
)
if not exist "%DASHBOARD_DIR%\.env.local" (
    echo ERROR: The dashboard .env.local file is missing.
    echo Set VITE_API_URL=http://127.0.0.1:8000 before starting.
    goto failed
)
if not exist "%DASHBOARD_DIR%\node_modules\vite\bin\vite.js" (
    echo ERROR: Frontend dependencies are missing.
    echo Run npm ci inside the development dashboard folder first.
    goto failed
)
where node >nul 2>nul
if errorlevel 1 (
    echo ERROR: Node.js was not found in PATH.
    goto failed
)

if /I "%~1"=="--check" (
    echo Prerequisite checks passed. No servers were started.
    exit /b 0
)

rem Reuse a database already listening, even if it was started outside the service.
call :port_open 5432
if errorlevel 1 powershell.exe -NoProfile -Command "$svc = Get-Service -Name 'postgresql-x64-17' -ErrorAction SilentlyContinue; if ($svc -and $svc.Status -ne 'Running') { try { Start-Service -Name $svc.Name -ErrorAction Stop } catch { Write-Host 'Windows permission is needed to start PostgreSQL. Please approve the administrator prompt.'; try { $helper = Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile -Command Start-Service -Name postgresql-x64-17 -ErrorAction Stop' -Wait -PassThru -ErrorAction Stop; if ($helper.ExitCode -ne 0) { exit 1 } } catch { Write-Host 'PostgreSQL could not start. Start its Windows service and try again.'; exit 1 } } }"
if errorlevel 1 goto failed

call :port_open 8000
if errorlevel 1 (
    echo Starting backend on http://127.0.0.1:8000 ...
    start "PPC Backend" /min "%ComSpec%" /d /k ""%~f0" --backend"
) else (
    echo Backend port 8000 is already running; reusing it.
)

call :port_open 5173
if errorlevel 1 (
    echo Starting dashboard on http://127.0.0.1:5173 ...
    start "PPC Dashboard" /min "%ComSpec%" /d /k ""%~f0" --dashboard"
) else (
    echo Dashboard port 5173 is already running; reusing it.
)

echo Waiting for both servers to be ready. First startup may take a few minutes...
powershell.exe -NoProfile -Command "$deadline = (Get-Date).AddMinutes(5); do { $ready = $true; foreach ($port in @(8000,5173)) { $client = New-Object System.Net.Sockets.TcpClient; try { if (-not $client.ConnectAsync('127.0.0.1',$port).Wait(500) -or -not $client.Connected) { $ready = $false } } catch { $ready = $false } finally { $client.Dispose() } }; if ($ready) { exit 0 }; Start-Sleep -Seconds 2 } while ((Get-Date) -lt $deadline); exit 1"
if errorlevel 1 (
    echo ERROR: A server did not start within five minutes.
    echo Open the PPC Backend or PPC Dashboard window to see the error.
    goto failed
)

echo.
echo Web app is ready: http://127.0.0.1:5173/
echo Server windows are minimized. Close them when you want to stop the project.
if /I not "%~1"=="--no-browser" start "" "http://127.0.0.1:5173/"
exit /b 0

:port_open
powershell.exe -NoProfile -Command "$client = New-Object System.Net.Sockets.TcpClient; try { if ($client.ConnectAsync('127.0.0.1',%~1).Wait(500) -and $client.Connected) { exit 0 }; exit 1 } catch { exit 1 } finally { $client.Dispose() }"
exit /b %errorlevel%

:run_backend
title PPC Backend
cd /d "%BACKEND_DIR%"
"%PYTHON_EXE%" -u manage.py runserver 127.0.0.1:8000
exit /b %errorlevel%

:run_dashboard
title PPC Dashboard
cd /d "%DASHBOARD_DIR%"
node node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173 --strictPort
exit /b %errorlevel%

:failed
echo.
if /I not "%~1"=="--check" pause
exit /b 1
