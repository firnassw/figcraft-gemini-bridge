@echo off
chcp 65001 >nul
title Setup FigCraft -^> Gemini Web (relay)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Setup-FigCraft-Relay.ps1" %*
echo.
pause
