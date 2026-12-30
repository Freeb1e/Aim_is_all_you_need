@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
if not exist ".venv\Scripts\python.exe" exit /b 0
".venv\Scripts\python.exe" -m aim.launch --stop
if errorlevel 1 pause
