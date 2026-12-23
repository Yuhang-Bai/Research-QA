@echo off
setlocal
set "RQ_DRAFT_SCRIPT=%~dp0ai\start.mjs"
where.exe node.exe >nul 2>&1
if errorlevel 1 (
    powershell.exe -NoProfile -Command "& (Join-Path (Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1 -ExpandProperty InstallLocation) 'dependencies\node\bin\node.exe') $env:RQ_DRAFT_SCRIPT"
) else (
    node.exe "%RQ_DRAFT_SCRIPT%"
)
if errorlevel 1 pause
