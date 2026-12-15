@echo off
chcp 65001 >nul
title novadesk-translate 翻译服务
cd /d "%~dp0"
echo.
echo   正在启动 novadesk-translate 翻译服务...
echo.
node serve.mjs
echo.
echo   服务已停止。按任意键关闭。
pause >nul
