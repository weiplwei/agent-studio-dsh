@echo off
rem One-click stop for AI Agent Studio (DSH edition)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1" %*
pause
