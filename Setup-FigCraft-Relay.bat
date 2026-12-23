@echo off
chcp 65001 >nul
title Setup FigCraft -^> Gemini Web (relay)
rem Dari terminal PowerShell 7, folder modulnya ikut terwarisi dan merusak 5.1.
set "PSModulePath="
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Setup-FigCraft-Relay.ps1" %*
echo.
pause
