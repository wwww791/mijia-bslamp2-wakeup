@echo off
chcp 65001 >nul
node "%~dp0serve-bundle.mjs"
pause
