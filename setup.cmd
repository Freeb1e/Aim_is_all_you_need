@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PYTHONNOUSERSITE=1"
set "PIP_DISABLE_PIP_VERSION_CHECK=1"
echo [1/4] Python 3.13
if not exist ".venv\Scripts\python.exe" (
    py -3.13 -m venv .venv
    if errorlevel 1 goto failed
)
echo [2/4] Install Python packages
".venv\Scripts\python.exe" -m pip install -r requirements-lock.txt
if errorlevel 1 goto failed
echo [3/4] Prepare map visibility data
".venv\Scripts\python.exe" -m aim.prepare %*
if errorlevel 1 goto failed
".venv\Scripts\python.exe" -m aim.ambient
if errorlevel 1 echo Optional ambient light skipped. Analysis is available.
echo [4/4] Build local web app
pushd web
call npm.cmd ci --no-fund --no-audit
if errorlevel 1 goto failed_web
call npm.cmd run build
if errorlevel 1 goto failed_web
popd
echo Ready. Run Start.cmd to open the workbench.
exit /b 0
:failed_web
popd
:failed
echo Setup failed. Please check Python 3.13 x64, Node.js 22, and network access.
pause
exit /b 1
