@echo off
setlocal
cd /d "%~dp0"

rem ============================================================
rem  Chay demo "Di cho tien loi": bam dup la xong.
rem  - May co Tailscale dang chay: mo duoc ca tren may tinh va dien thoai
rem    (cung dia chi https://<ten-may>.ts.net:8443, dien thoai can dang nhap cung tailnet).
rem  - Khong co Tailscale: chi may tinh, http://localhost:<PORT>.
rem  - demo.bat local : bo qua Tailscale.
rem  - Bien tuy chon: PG_PORT (mac dinh 5432), DEMO_NO_BROWSER=1.
rem  Dung: Ctrl+C trong cua so nay.
rem ============================================================

set "TS_EXE=C:\Program Files\Tailscale\tailscale.exe"
rem Cong HTTPS rieng cho demo, khong dung 443 de khong ghi de Tailscale Serve khac tren may.
set "TS_PORT=8443"
set "DOCKER_EXE=C:\Program Files\Docker\Docker\Docker Desktop.exe"
set "PG_CONTAINER=dctl-pg"
if not defined PG_PORT set "PG_PORT=5432"
set "TS_ON="
set "EXIT_CODE=0"

if not exist ".env" (
  echo [Loi] Thieu file .env. Copy .env.example thanh .env, dat DATABASE_URL va BOOTSTRAP_ADMIN_PASSWORD.
  set "EXIT_CODE=1"
  goto cleanup
)

rem Doc PORT tu .env (mac dinh 3000)
set "APP_PORT=3000"
for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do (
  if /i "%%a"=="PORT" if not "%%b"=="" set "APP_PORT=%%b"
)
set "APP_PORT=%APP_PORT: =%"
set "APP_PORT=%APP_PORT:"=%"
for /f "usebackq delims=" %%p in (`powershell -NoProfile -Command "if ('%APP_PORT%' -match '^\d+$' -and [int]'%APP_PORT%' -ge 1 -and [int]'%APP_PORT%' -le 65535) { '%APP_PORT%' } else { '3000' }"`) do set "APP_PORT=%%p"

rem ---- 1. Docker Desktop ----
docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
if not exist "%DOCKER_EXE%" (
  echo [Loi] Docker chua chay va khong tim thay "%DOCKER_EXE%". Hay mo Docker Desktop thu cong roi chay lai.
  set "EXIT_CODE=1"
  goto cleanup
)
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
set "EXIT_CODE=1"
goto cleanup
:docker_ready

rem ---- 2. Postgres (container dctl-pg, cong 127.0.0.1:%PG_PORT%:5432, du 2 DB dev + test) ----
docker start %PG_CONTAINER% >nul 2>&1
if errorlevel 1 (
  echo Chua co container %PG_CONTAINER%, dang tao moi o 127.0.0.1:%PG_PORT%:5432...
  docker run -d --name %PG_CONTAINER% -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=dichotienloi_dev -p 127.0.0.1:%PG_PORT%:5432 postgres:16-alpine >nul
  if errorlevel 1 (
    echo [Loi] Khong tao duoc container Postgres ^(kiem tra cong %PG_PORT% co bi chiem khong; co the dat PG_PORT=55432^).
    set "EXIT_CODE=1"
    goto cleanup
  )
)
set /a tries=0
:wait_pg
docker exec %PG_CONTAINER% pg_isready -U postgres >nul 2>&1
if not errorlevel 1 goto pg_ready
set /a tries+=1
if %tries% geq 30 (
  echo [Loi] Postgres chua san sang.
  set "EXIT_CODE=1"
  goto cleanup
)
timeout /t 2 /nobreak >nul
goto wait_pg
:pg_ready

docker exec %PG_CONTAINER% psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='dichotienloi_dev'" | findstr /b /c:"1" >nul
if errorlevel 1 (
  docker exec %PG_CONTAINER% createdb -U postgres dichotienloi_dev >nul
  if errorlevel 1 (
    echo [Loi] Khong tao duoc DB dichotienloi_dev.
    set "EXIT_CODE=1"
    goto cleanup
  )
)
docker exec %PG_CONTAINER% psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='dichotienloi_test'" | findstr /b /c:"1" >nul
if errorlevel 1 (
  docker exec %PG_CONTAINER% createdb -U postgres dichotienloi_test >nul
  if errorlevel 1 (
    echo [Loi] Khong tao duoc DB dichotienloi_test.
    set "EXIT_CODE=1"
    goto cleanup
  )
)

rem ---- 3. Cai dat dependency (neu thieu), build va nap du lieu mau ----
if not exist "node_modules\web-push" (
  echo Thieu dependency trong node_modules, dang chay npm install...
  call npm install
  if errorlevel 1 (
    echo [Loi] npm install that bai.
    set "EXIT_CODE=1"
    goto cleanup
  )
)

call npm run build
if errorlevel 1 (
  echo [Loi] Build that bai.
  set "EXIT_CODE=1"
  goto cleanup
)
call npm run seed:demo
if errorlevel 1 (
  echo [Loi] Nap du lieu mau that bai.
  set "EXIT_CODE=1"
  goto cleanup
)

rem ---- 4. Tailscale: chi bat SAU khi build va seed:demo thanh cong ----
set "OPEN_URL=http://localhost:%APP_PORT%"
if /i "%~1"=="local" goto start_server

if not exist "%TS_EXE%" (
  set "TS_EXE="
  for /f "usebackq delims=" %%t in (`where tailscale 2^>nul`) do (
    if not defined TS_EXE set "TS_EXE=%%t"
  )
)
if not defined TS_EXE goto no_tailscale
"%TS_EXE%" status >nul 2>&1
if errorlevel 1 goto no_tailscale

set "TS_HOST="
for /f "usebackq delims=" %%h in (`powershell -NoProfile -Command "try { $h = (& '%TS_EXE%' status --json | ConvertFrom-Json).Self.DNSName.TrimEnd('.'); if ($h -match '^[A-Za-z0-9.-]+$') { $h } } catch { '' }"`) do set "TS_HOST=%%h"
if not defined TS_HOST goto no_tailscale

"%TS_EXE%" serve --bg --https=%TS_PORT% %APP_PORT% >nul
if errorlevel 1 (
  echo [Canh bao] tailscale serve that bai - lan dau co the can bat HTTPS/Serve cho tailnet. Chay rieng tren may tinh.
  goto start_server
)
set "TS_ON=1"
rem Server chi nhan request co Origin = APP_BASE_URL, nen ca may tinh va dien thoai dung chung dia chi nay.
rem Bien dat o day duoc uu tien hon .env. TRUST_PROXY=loopback de LoginLimiter nhan dung IP client.
set "APP_BASE_URL=https://%TS_HOST%:%TS_PORT%"
set "COOKIE_SECURE=true"
set "TRUST_PROXY=loopback"
set "OPEN_URL=%APP_BASE_URL%"
goto start_server

:no_tailscale
echo Khong thay Tailscale dang chay - chi mo tren may tinh.

:start_server
echo.
echo ============================================================
echo  Mo: %OPEN_URL%
if defined TS_ON echo  (dien thoai va may tinh deu mo dia chi nay; localhost se khong dang nhap duoc)
if defined TS_ON echo  Tren dien thoai PHAI go ca "https://" - thieu thi trinh duyet tai ve file "document" va man hinh trang.
echo  Tai khoan mau (ten dang nhap / mat khau):
echo    admin      / admin123      - quan tri vien
echo    truongnhom / truongnhom123 - truong nhom "Gia dinh Minh Anh"
echo    thanhvien  / thanhvien123  - thanh vien cung nhom
echo    canhan     / canhan123     - ca nhan, co loi moi vao nhom
echo  Dung server: Ctrl+C, roi chon N de tat luon Tailscale Serve cong %TS_PORT%.
echo ============================================================
echo.

if not defined DEMO_NO_BROWSER start "" /b powershell -NoProfile -Command "Start-Sleep -Seconds 4; Start-Process '%OPEN_URL%'"
node dist/bootstrap/server.js
set "EXIT_CODE=%ERRORLEVEL%"

:cleanup
if defined TS_ON "%TS_EXE%" serve --https=%TS_PORT% off >nul 2>&1
if not "%EXIT_CODE%"=="0" pause
exit /b %EXIT_CODE%
