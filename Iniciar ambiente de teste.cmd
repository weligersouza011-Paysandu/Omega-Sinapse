@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bancoLocalTeste.ps1" Iniciar
if errorlevel 1 exit /b 1
call npm start
