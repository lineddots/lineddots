@echo off
rem Closes the Lined Guard service.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1" -Stop
timeout /t 2 >nul
