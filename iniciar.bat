@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "ELECTRON_CACHE=%~dp0.cache\electron"
set "electron_config_cache=%~dp0.cache\electron"
if not exist "%~dp0node_modules\electron\dist\electron.exe" (
  where node.exe >nul 2>nul
  if errorlevel 1 (
    echo Node.js nao encontrado. Instale Node.js LTS ou use o atalho do pacote.
    pause
    exit /b 1
  )
  where npm.cmd >nul 2>nul
  if errorlevel 1 (
    echo npm nao encontrado. Reinstale o Node.js com npm.
    pause
    exit /b 1
  )
  echo Instalando dependencias. Esta primeira etapa precisa de internet...
  call npm.cmd install
  if errorlevel 1 (
    echo A instalacao falhou. Confira a conexao e execute novamente.
    pause
    exit /b 1
  )
)
if not exist "%~dp0.cache\atalho.txt" (
  powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0scripts\criar-atalho.ps1"
  if errorlevel 1 (
    echo Nao foi possivel criar o atalho. Confira a mensagem acima.
    pause
    exit /b 1
  )
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
if errorlevel 1 (
  echo O Laquila Eventos nao iniciou.
  pause
  exit /b 1
)
exit /b 0
