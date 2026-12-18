@echo off
REM TalonBit (TLBT) — Windows Launcher (CPU, Multi-GPU 1-10+ GPUs, or CPU+GPU Together)
REM Never closes silently: runs PowerShell with -NoExit and pauses on any error.
setlocal EnableDelayedExpansion
title TalonBit (TLBT) Miner

set "ADDRESS="
set "MODE=both"
set "GPUS=all"
set "POOL=pool.talonbit.com"
set "PORT=3333"

echo ============================================================
echo    TalonBit (TLBT) Windows Miner Launcher
echo ============================================================
echo.

if "!ADDRESS!"=="" (
  set /p ADDRESS=Paste your TLBT Wallet Address: 
)
if "!ADDRESS!"=="" (
  echo [ERROR] Wallet address is required. Create one at https://talonbit.com
  pause
  exit /b 1
)

echo.
echo Choose mining mode:
echo   1) CPU + ALL GPUs Together (Recommended)
echo   2) GPU / Multi-GPU Only (1 to 10+ NVIDIA/AMD GPUs)
echo   3) CPU Only
set /p CHOICE=Select [1]: 
if "!CHOICE!"=="2" set "MODE=gpu"
if "!CHOICE!"=="3" set "MODE=cpu"

echo.
echo Starting TalonBit Miner in PowerShell...
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([ScriptBlock]::Create((Invoke-RestMethod 'https://talonbit.com/downloads/talonbit-miner.ps1'))) -Address '!ADDRESS!' -Mode '!MODE!' -Gpus '!GPUS!' -PoolHost '!POOL!' -PoolPort !PORT!"
if errorlevel 1 (
  echo.
  echo [ERROR] Miner exited with an error. Check your internet connection or wallet address.
)
pause
