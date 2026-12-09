@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo ยังไม่มี Node.js
  echo ติดตั้งจาก https://nodejs.org แล้วเปิดไฟล์นี้อีกครั้ง
  pause
  exit /b 1
)
if not exist node_modules (
  echo กำลังติดตั้งครั้งแรก...
  call npm install
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo เปิดเบราว์เซอร์ที่ http://localhost:8080
start "" http://localhost:8080
call npm run dev
pause
