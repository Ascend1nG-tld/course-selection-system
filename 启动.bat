@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 课程选课管理系统

rem 优先使用项目内自带的便携版 Node，其次使用系统安装的 Node
set "NODE_EXE=%~dp0node\node.exe"
set "NPM_CMD=%~dp0node\npm.cmd"
if not exist "%NODE_EXE%" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo.
    echo [错误] 没有找到 Node.js。
    echo 请安装 Node.js LTS： https://nodejs.org
    echo.
    pause
    exit /b
  )
  set "NODE_EXE=node"
  set "NPM_CMD=npm"
)

if not exist node_modules (
  echo 首次运行，正在安装依赖，请稍等 1~2 分钟...
  call "%NPM_CMD%" install --registry=https://registry.npmmirror.com
  if errorlevel 1 (
    echo.
    echo [错误] 依赖安装失败，请检查网络后重试。
    echo.
    pause
    exit /b
  )
)

echo.
echo 正在启动服务，浏览器会自动打开 http://localhost:3000
echo 演示账号： 学生 2026001/123456    管理员 admin/admin123
echo 关闭本窗口即停止服务。
echo.
start "" http://localhost:3000
"%NODE_EXE%" server.js
pause
