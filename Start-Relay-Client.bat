@echo off
cd /d %~dp0
echo Menjalankan relay client. Ctrl+C untuk Stop (Gemini akan menerima 503).
node client\relay-client.mjs
pause
