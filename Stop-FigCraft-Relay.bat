@echo off
chcp 65001 >nul
title Stop FigCraft -^> Gemini Web (relay)
rem Dari terminal PowerShell 7, folder modulnya ikut terwarisi dan merusak 5.1.
set "PSModulePath="
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Stop-FigCraft-Relay.ps1" %*
echo.
pause
