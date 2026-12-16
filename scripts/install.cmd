@echo off
rem One-click install / environment check for AI Agent Studio (DSH edition)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
if errorlevel 1 pause
