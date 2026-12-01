@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo   discord-ai-bot - Baslatiliyor...
echo ==========================================
echo.

if not exist "node_modules" (
    echo [HATA] node_modules bulunamadi! Once install.bat dosyasini calistirin.
    pause
    exit /b 1
)

if not exist ".env" (
    echo [HATA] .env dosyasi bulunamadi! Once install.bat calistirin veya .env.example dosyasini .env olarak kopyalayip anahtarlari girin.
    pause
    exit /b 1
)

call npm run dev

echo.
echo Bot durdu. Kapatmak icin bir tusa basin...
pause
