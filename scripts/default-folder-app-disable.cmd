@echo off
rem Remove the default folder-app registration and go back to Explorer (deletes HKCU keys only).
for %%C in (Folder Directory Drive) do reg delete "HKCU\Software\Classes\%%C\shell\open" /f >nul 2>&1
echo [OK] Removed. Folders will open with Explorer again.
pause
