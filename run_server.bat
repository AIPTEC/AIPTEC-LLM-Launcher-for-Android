@echo off
chcp 65001 >nul
cd /d %~dp0
echo Запуск «Мой LLM»... открыть http://localhost:8070
python server\app.py --port 8070
pause
