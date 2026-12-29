@echo off
chcp 65001 >nul
title Shixi Codex Backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server\start.ps1"
echo.
pause
