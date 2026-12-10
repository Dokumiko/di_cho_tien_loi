@echo off
setlocal
cd /d "%~dp0"

rem ============================================================
rem  Chay demo "Di cho tien loi": bam dup la xong.
rem  - May co Tailscale dang chay: mo duoc ca tren may tinh va dien thoai
rem    (cung dia chi https://<ten-may>.ts.net:8443, dien thoai can dang nhap cung tailnet).
rem  - Khong co Tailscale: chi may tinh, http://localhost:3000.
rem  - demo.bat local : bo qua Tailscale.
rem  Dung: Ctrl+C trong cua so nay.
rem ============================================================

set "TS_EXE=C:\Program Files\Tailscale\tailscale.exe"
rem Cong HTTPS rieng cho demo, khong dung 443 de khong ghi de Tailscale Serve khac tren may.
set "TS_PORT=8443"
set "DOCKER_EXE=C:\Program Files\Docker\Docker\Docker Desktop.exe"
set "PG_CONTAINER=dctl-pg"

if not exist ".env" (
  echo [Loi] Thieu file .env. Copy .env.example thanh .env, dat DATABASE_URL va BOOTSTRAP_ADMIN_PASSWORD.
  pause
  exit /b 1
)

rem ---- 1. Docker Desktop ----
docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
echo Dang bat Docker Desktop...
start "" "%DOCKER_EXE%"
set /a tries=0
:wait_docker
timeout /t 3 /nobreak >nul
docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
set /a tries+=1
if %tries% lss 40 goto wait_docker
echo [Loi] Docker Desktop khong khoi dong duoc.
pause
exit /b 1
:docker_ready

rem ---- 2. Postgres (container theo CLAUDE.md, cong 55432) ----
docker start %PG_CONTAINER% >nul 2>&1
if errorlevel 1 (
  echo Chua co container %PG_CONTAINER%, dang tao moi...
  docker run -d --name %PG_CONTAINER% -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=dichotienloi_dev -p 55432:5432 postgres:16-alpine >nul
  if errorlevel 1 (
    echo [Loi] Khong tao duoc container Postgres.
    pause
    exit /b 1
  )
)
set /a tries=0
:wait_pg
docker exec %PG_CONTAINER% pg_isready -U postgres >nul 2>&1
if not errorlevel 1 goto pg_ready
set /a tries+=1
if %tries% geq 30 (
  echo [Loi] Postgres chua san sang.
  pause
  exit /b 1
)
timeout /t 2 /nobreak >nul
goto wait_pg
:pg_ready

rem ---- 3. Tailscale: co thi bat, khong co thi bo qua ----
set "OPEN_URL=http://localhost:3000"
set "TS_ON="
if /i "%~1"=="local" goto build
if not exist "%TS_EXE%" goto no_tailscale
"%TS_EXE%" status >nul 2>&1
if errorlevel 1 goto no_tailscale
set "TS_HOST="
for /f "usebackq delims=" %%h in (`powershell -NoProfile -Command "try { (& '%TS_EXE%' status --json | ConvertFrom-Json).Self.DNSName.TrimEnd('.') } catch { '' }"`) do set "TS_HOST=%%h"
if not defined TS_HOST goto no_tailscale
"%TS_EXE%" serve --bg --https=%TS_PORT% 3000 >nul
if errorlevel 1 (
  echo [Canh bao] tailscale serve that bai - lan dau co the can bat HTTPS/Serve cho tailnet. Chay rieng tren may tinh.
  goto build
)
set "TS_ON=1"
rem Server chi nhan request co Origin = APP_BASE_URL, nen ca may tinh va dien thoai dung chung dia chi nay.
rem Bien dat o day duoc uu tien hon .env.
set "APP_BASE_URL=https://%TS_HOST%:%TS_PORT%"
set "COOKIE_SECURE=true"
set "OPEN_URL=%APP_BASE_URL%"
goto build
:no_tailscale
echo Khong thay Tailscale dang chay - chi mo tren may tinh.

:build
rem ---- 4. Build, nap du lieu mau (chay lai nhieu lan van an toan), chay server ----
call npm run build
if errorlevel 1 (
  echo [Loi] Build that bai.
  pause
  exit /b 1
)
call npm run seed:demo
if errorlevel 1 (
  echo [Loi] Nap du lieu mau that bai.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo  Mo: %OPEN_URL%
if defined TS_ON echo  (dien thoai va may tinh deu mo dia chi nay; localhost se khong dang nhap duoc)
echo  Tai khoan mau (mat khau chung DemoUser#2026!):
echo    minh_anh   - truong nhom "Gia dinh Minh Anh"
echo    quoc_bao   - thanh vien cung nhom
echo    lan_phuong - ca nhan, co loi moi vao nhom
echo  Dung server: Ctrl+C, roi chon N de tat luon Tailscale Serve cong %TS_PORT%.
echo ============================================================
echo.

if not defined DEMO_NO_BROWSER start "" cmd /c "timeout /t 4 /nobreak >nul & start "" %OPEN_URL%"
node dist/bootstrap/server.js

if defined TS_ON "%TS_EXE%" serve --https=%TS_PORT% off >nul 2>&1
