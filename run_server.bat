@echo off
chcp 65001 >nul
cd /d %~dp0
echo.
echo  AIPTEC LLM Launcher
echo  ====================
echo.
echo  Компьютер:  http://localhost:8070
echo  Телефон:    адрес http://IP-компьютера:8070 (указан в приложении, IP — в строке ниже)
echo.
rem браузер открываем с задержкой, чтобы сервер уже успел подняться
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8070"
python server\app.py --port 8070 --host 0.0.0.0
pause