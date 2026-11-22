@echo off
rem Register Nexfold as the default folder-opening app (per-user, HKCU only).
rem For PCs where the in-app toggle is blocked by Defender behavior detection.
rem Usage: double-click, or pass the exe path as an argument if installed elsewhere.
setlocal

set "EXE=%~1"
if not defined EXE set "EXE=%LOCALAPPDATA%\Nexfold\Nexfold.exe"
if not exist "%EXE%" set "EXE=%ProgramFiles%\Nexfold\Nexfold.exe"
rem Before the rename (CustomExplorer, up to v1.5.8) the install folder and exe had the old name.
if not exist "%EXE%" set "EXE=%LOCALAPPDATA%\CustomExplorer\CustomExplorer.exe"
if not exist "%EXE%" set "EXE=%ProgramFiles%\CustomExplorer\CustomExplorer.exe"
if not exist "%EXE%" (
  echo [ERROR] Nexfold.exe not found.
  echo Usage: %~nx0 "C:\path\to\Nexfold.exe"
  pause
  exit /b 1
)

for %%C in (Folder Directory Drive) do (
  reg add "HKCU\Software\Classes\%%C\shell\open\command" /ve /t REG_SZ /d "\"%EXE%\" \"%%1\"" /f >nul
  rem Blank out DelegateExecute so the HKLM Explorer delegation does not win.
  reg add "HKCU\Software\Classes\%%C\shell\open\command" /v DelegateExecute /t REG_SZ /d "" /f >nul
)

echo [OK] Registered: %EXE%
echo Win+R etc. folder open will now use Nexfold.
pause
