@echo off
chcp 65001 >nul
title Stop FigCraft -^> Gemini Web (relay)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Stop-FigCraft-Relay.ps1" %*
echo.
pause
