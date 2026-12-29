@echo off
chcp 65001 >nul
echo 正在手动备份《时隙卡册》Cloudflare D1 云端数据库...
node "%~dp0scripts\backup-d1.mjs"
echo.
pause
