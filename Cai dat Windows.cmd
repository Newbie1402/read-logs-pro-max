@echo off
rem Bam dup: tu build tu source, cai va tao icon. Chay lai de cap nhat, cau hinh cu duoc giu.
setlocal
title Cai dat Log Viewer
cd /d "%~dp0" || goto loi
if not exist "go.mod" goto chua_giai_nen

rem doi phien ban thi doi ca sha256 (https://go.dev/dl) va trong file cai Mac-Linux
set "GO_VERSION=1.27.1"
set "GO_SHA=a3911b5e0e1b1053f25ed0675f4c1c6aad1e2bfcf253df2b9be4caabd2edd95d"
set "TOOLS=%CD%\.go-toolchain"
set "GO_DIR=%TOOLS%\%GO_VERSION%"

set "GO_MINOR=0"
for /f "tokens=2 delims=." %%v in ('go env GOVERSION 2^>nul') do set "GO_MINOR=%%v"
if %GO_MINOR% GEQ 22 goto build

if exist "%GO_DIR%\go\bin\go.exe" goto dung_go_tam
echo May chua co Go, tai ban dung tam (khoang 80 MB, chi lan dau)...
if not exist "%GO_DIR%" mkdir "%GO_DIR%"
set "GO_ZIP=%TOOLS%\go.zip"
powershell -NoProfile -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; Invoke-WebRequest -UseBasicParsing \"https://go.dev/dl/go$env:GO_VERSION.windows-amd64.zip\" -OutFile $env:GO_ZIP; if((Get-FileHash $env:GO_ZIP -Algorithm SHA256).Hash -ne $env:GO_SHA){throw 'File Go tai ve bi hong'}; Expand-Archive -Force $env:GO_ZIP $env:GO_DIR" || goto loi
del "%GO_ZIP%"

:dung_go_tam
set "PATH=%GO_DIR%\go\bin;%PATH%"
set "GOROOT=%GO_DIR%\go"
set "GOPATH=%TOOLS%\path"
set "GOCACHE=%TOOLS%\cache"
set "GOFLAGS=-modcacherw"

:build
echo Dang build, lan dau mat vai phut...
set "OUT=dist\cai-dat"
if not exist "%OUT%" mkdir "%OUT%"
rem file .syso nam canh main.go thi exe co icon
copy /y "windows\LogViewer_windows_amd64.syso" . >nul || goto loi
set "GOOS=windows"
set "GOARCH=amd64"
set "CGO_ENABLED=0"
go build -trimpath -ldflags="-s -w -H=windowsgui" -o "%OUT%\LogViewer.exe" . || goto loi
del "LogViewer_windows_amd64.syso"
copy /y "windows\Cai dat.cmd" "%OUT%\Cai dat.cmd" >nul || goto loi
if exist ".env" copy /y ".env" "%OUT%\.env" >nul
call "%OUT%\Cai dat.cmd"
exit /b %errorlevel%

:chua_giai_nen
echo Hay giai nen ca file zip truoc, roi chay lai file nay trong thu muc da giai nen.
pause
exit /b 1

:loi
echo.
echo Cai chua xong. Chup man hinh nay gui cho nguoi dua app.
pause
exit /b 1
