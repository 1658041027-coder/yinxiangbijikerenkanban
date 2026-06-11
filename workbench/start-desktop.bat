@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动个人工作台（桌面开发模式）...
call npm run dev:desktop
