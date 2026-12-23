@echo off
chcp 65001 >nul
title Start FigCraft -^> Gemini Web (relay)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Start-FigCraft-Relay.ps1" %*
echo.
pause
