@echo off
rem Cai Log Viewer cho rieng user nay: khong can quyen admin. Chay lai de cap nhat, cau hinh cu duoc giu.
setlocal
title Cai dat Log Viewer
set "LV_SRC=%~dp0"
set "LV_DIR=%LOCALAPPDATA%\Programs\LogViewer"

if not exist "%LV_SRC%LogViewer.exe" goto chua_giai_nen

rem ban cu dang chay thi khong ghi de duoc file
taskkill /im LogViewer.exe /f >nul 2>&1 && ping -n 2 127.0.0.1 >nul

if not exist "%LV_DIR%" mkdir "%LV_DIR%"
copy /y "%LV_SRC%LogViewer.exe" "%LV_DIR%\LogViewer.exe" >nul || goto loi_copy
if exist "%LV_SRC%.env" if not exist "%LV_DIR%\.env" copy "%LV_SRC%.env" "%LV_DIR%\.env" >nul

powershell -NoProfile -Command "$ErrorActionPreference='Stop'; $w=New-Object -ComObject WScript.Shell; foreach($d in 'Desktop','Programs'){$s=$w.CreateShortcut((Join-Path ([Environment]::GetFolderPath($d)) 'Log Viewer.lnk')); $s.TargetPath=\"$env:LV_DIR\LogViewer.exe\"; $s.WorkingDirectory=$env:LV_DIR; $s.Save()}" || goto loi_shortcut

echo Da cai xong. Icon "Log Viewer" nam o Desktop va menu Start.
start "" "%LV_DIR%\LogViewer.exe"
ping -n 4 127.0.0.1 >nul
exit /b 0

:chua_giai_nen
echo Khong thay LogViewer.exe. Hay giai nen ca file zip truoc, roi chay lai file nay.
pause
exit /b 1

:loi_copy
echo Khong chep duoc vao "%LV_DIR%". Hay thoat Log Viewer dang chay roi thu lai.
pause
exit /b 1

:loi_shortcut
echo Da cai app nhung khong tao duoc shortcut.
echo Trong thu muc sap mo: bam chuot phai LogViewer.exe, chon Send to, Desktop.
pause
explorer "%LV_DIR%"
exit /b 1
