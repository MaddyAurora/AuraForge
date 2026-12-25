@echo off
setlocal
title AuraForge - Desktop testing
pushd "%~dp0" || exit /b 1
if /I "%~1"=="--build-only" goto build
if /I "%~1"=="--run-only" goto launch
if /I "%~1"=="--smoke" goto smoke
if /I "%~1"=="--portable" goto portable
if /I "%~1"=="--installers" goto installers
echo.
echo   AuraForge    /    Desktop testing
echo.
echo   B   Build changes and open AuraForge
echo   R   Run the last build
echo   P   Make the portable folder, dist\AuraForge
echo   I   Make the installers and the portable zip from that folder
echo   Q   Quit
echo.
echo   Close the previous test window before building.
choice /c BRPIQ /n /m "  Choose B, R, P, I or Q [B in 8 seconds] " /t 8 /d B
if errorlevel 5 goto done
if errorlevel 4 goto installers
if errorlevel 3 goto portable
if errorlevel 2 goto launch
if not errorlevel 1 goto failed
:build
echo [1/4] Building the desktop process...
python -B dev\windows\guard.py main
if errorlevel 1 goto failed
echo [2/4] Building the preload bridge...
python -B dev\windows\guard.py preload
if errorlevel 1 goto failed
echo [3/4] Building the stylesheet...
python -B dev\windows\guard.py styles
if errorlevel 1 goto failed
echo [4/4] Building the interface. This can take a minute...
python -B dev\windows\guard.py renderer
if errorlevel 1 goto failed
if /I "%~1"=="--build-only" goto done
:launch
echo Opening AuraForge. Keep this console open until you close the app.
python -B dev\windows\guard.py desktop
if errorlevel 1 goto failed
goto done
:portable
echo [1/2] Building the stylesheet...
python -B dev\windows\guard.py styles
if errorlevel 1 goto failed
echo [2/2] Building the portable folder. This takes about five minutes...
python -B dev\windows\guard.py package
if errorlevel 1 goto failed
if "%~1"=="" pause
goto done
:installers
echo Making the installers. This takes several minutes...
python -B dev\windows\installers.py
if errorlevel 1 goto failed
if "%~1"=="" pause
goto done
:smoke
python -B dev\windows\guard.py smoke
if errorlevel 1 goto failed
:done
popd
exit /b 0
:failed
echo.
echo Stopped. No automatic retry. Read the message above.
if "%~1"=="" pause
popd
exit /b 1
