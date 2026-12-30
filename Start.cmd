@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONNOUSERSITE=1"
if not exist ".venv\Scripts\python.exe" goto init
if not exist "web\dist\index.html" goto init
goto run
:init
call setup.cmd
if errorlevel 1 exit /b 1
:run
".venv\Scripts\python.exe" -m aim.launch %*
if errorlevel 1 (
    echo Startup failed. Please run setup.cmd and check the message above.
    pause
    exit /b 1
)
exit /b 0
