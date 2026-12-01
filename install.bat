@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo   discord-ai-bot - Kurulum (Install)
echo ==========================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [HATA] Node.js bulunamadi! Lutfen https://nodejs.org adresinden LTS surumunu yukleyin.
    pause
    exit /b 1
)

echo [1/4] Node.js surumu:
node -v
echo.

echo [2/4] Paketler yukleniyor (npm install)...
call npm install
if errorlevel 1 (
    echo [HATA] npm install basarisiz oldu.
    pause
    exit /b 1
)
echo.

echo [3/4] Gerekli binary scriptleri onaylaniyor...
call npm install-scripts approve ffmpeg-static esbuild protobufjs @discordjs/opus yt-dlp-exec >nul 2>&1
echo.

if not exist ".env" (
    echo [UYARI] .env dosyasi bulunamadi! .env.example dosyasindan olusturuluyor...
    copy ".env.example" ".env" >nul
    echo Lutfen .env dosyasini acip Discord, Groq ve Gemini anahtarlarinizi girin.
    echo.
)

echo [4/4] TypeScript derleme kontrolu (npx tsc --noEmit)...
call npx tsc --noEmit
if errorlevel 1 (
    echo [HATA] TypeScript kontrolu basarisiz oldu.
    pause
    exit /b 1
)

echo.
echo ==========================================
echo   Kurulum tamamlandi!
echo   Botu baslatmak icin start.bat dosyasini calistirin.
echo ==========================================
pause
