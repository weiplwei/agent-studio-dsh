@echo off
rem One-click start for AI Agent Studio (DSH edition)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
if errorlevel 1 pause
