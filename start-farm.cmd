@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
if not defined PORT set PORT=4317
echo 語感農場啟動中，約 2 秒後會自動開啟 http://127.0.0.1:%PORT%/ （關閉這個視窗就會停止服務）
start "" /b powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process http://127.0.0.1:%PORT%/"
node server.mjs %*
