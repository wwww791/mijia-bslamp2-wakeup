@echo off
chcp 65001 >nul
start "光唤醒 Web" node "%~dp0wake-web.mjs"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8787/"
