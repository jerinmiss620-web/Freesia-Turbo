@echo off
chcp 65001 >nul
echo ============================================================
echo   Freesia Turbo · Rust fancy-regex WASM 底座 一键编译脚本
echo ============================================================
echo.

where cargo >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Rust / Cargo。
  echo 请先前往 https://rustup.rs/ 下载 rustup-init.exe 安装 Rust 工具链，安装完成后重新双击本脚本。
  pause
  exit /b 1
)

echo [1/3] 确保已安装 wasm32-unknown-unknown 编译目标...
rustup target add wasm32-unknown-unknown
if errorlevel 1 (
  echo [错误] 安装 wasm32-unknown-unknown 失败，请检查网络连接。
  pause
  exit /b 1
)

echo.
echo [2/3] 正在编译 Release 版单文件 WASM...
cargo build --target wasm32-unknown-unknown --release
if errorlevel 1 (
  echo [错误] 编译失败，请查看上方报错信息。
  pause
  exit /b 1
)

echo.
echo [3/3] 自动安装到扩展目录 ..\wasm\st_regex_shield.wasm ...
if not exist "..\wasm" mkdir "..\wasm"
copy /Y "target\wasm32-unknown-unknown\release\st_regex_shield.wasm" "..\wasm\st_regex_shield.wasm" >nul
echo.
echo ============================================================
echo   编译并安装成功！
echo   产物位置：..\wasm\st_regex_shield.wasm
echo   下一步：直接按 F5 刷新 SillyTavern，Freesia 加速侠会自动加载！
echo ============================================================
pause
