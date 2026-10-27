param(
  [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot),
  [string]$DestinationDirectory,
  [switch]$SkipRefresh,
  [switch]$NoMarker
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$project = (Resolve-Path -LiteralPath $ProjectRoot).Path
if (-not $DestinationDirectory) { $DestinationDirectory = [Environment]::GetFolderPath('Desktop') }
if (-not $DestinationDirectory) { throw 'Nao foi possivel localizar a Area de Trabalho.' }
$destination = (Resolve-Path -LiteralPath $DestinationDirectory).Path
$linkPath = Join-Path $destination 'Laquila Eventos.lnk'
$iconPath = Join-Path $project 'build\icon.ico'
if (-not (Test-Path -LiteralPath $iconPath -PathType Leaf)) { throw 'Icone ausente. Execute npm run icone.' }
$package = Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$latest = [DateTime]::MinValue
foreach ($relative in $package.build.files) {
  if ($relative -isnot [string] -or $relative.Contains('*')) { throw 'A lista de arquivos de runtime precisa conter caminhos explicitos.' }
  $source = Get-Item -LiteralPath (Join-Path $project $relative)
  if ($source.LastWriteTimeUtc -gt $latest) { $latest = $source.LastWriteTimeUtc }
}
$icon = Get-Item -LiteralPath $iconPath
if ($icon.LastWriteTimeUtc -gt $latest) { $latest = $icon.LastWriteTimeUtc }
$archivePath = Join-Path $project 'dist\win-unpacked\resources\app.asar'
$unpackedPath = Join-Path $project 'dist\win-unpacked\BassBoost.exe'
$portablePath = Join-Path $project 'dist\BassBoost.exe'
$target = Join-Path $project 'node_modules\electron\dist\electron.exe'
$arguments = '"' + $project + '"'
$mode = 'source'
if ((Test-Path -LiteralPath $archivePath -PathType Leaf) -and (Get-Item -LiteralPath $archivePath).LastWriteTimeUtc -ge $latest) {
  if (Test-Path -LiteralPath $unpackedPath -PathType Leaf) { $target = $unpackedPath; $arguments = ''; $mode = 'win-unpacked' }
  elseif ((Test-Path -LiteralPath $portablePath -PathType Leaf) -and (Get-Item -LiteralPath $portablePath).LastWriteTimeUtc -ge (Get-Item -LiteralPath $archivePath).LastWriteTimeUtc) {
    $target = $portablePath; $arguments = ''; $mode = 'portable'
  }
}
if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw 'Executavel atual ausente. Execute npm install ou npm run dist:dir.' }
# Recreate only this exact shortcut; never recurse or remove a computed directory.
if (Test-Path -LiteralPath $linkPath) { Remove-Item -LiteralPath $linkPath -Force }
$shell = New-Object -ComObject WScript.Shell
try {
  $shortcut = $shell.CreateShortcut($linkPath)
  $shortcut.TargetPath = $target
  $shortcut.Arguments = $arguments
  $shortcut.WorkingDirectory = $project
  $shortcut.IconLocation = $iconPath + ',0'
  $shortcut.Description = 'Laquila Eventos - player, volume e som para eventos'
  $shortcut.WindowStyle = 1
  $shortcut.Save()
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shortcut)
  $saved = $shell.CreateShortcut($linkPath)
  $result = [ordered]@{ linkPath = $linkPath; target = $saved.TargetPath; arguments = $saved.Arguments; workingDirectory = $saved.WorkingDirectory; iconLocation = $saved.IconLocation; description = $saved.Description; mode = $mode }
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($saved)
} finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) }
if (-not $NoMarker) {
  $cache = Join-Path $project '.cache'
  [void][IO.Directory]::CreateDirectory($cache)
  [IO.File]::WriteAllText((Join-Path $cache 'atalho.txt'), $linkPath, (New-Object Text.UTF8Encoding($false)))
}
if (-not $SkipRefresh) {
  $refresh = Join-Path $env:SystemRoot 'System32\ie4uinit.exe'
  if (Test-Path -LiteralPath $refresh) { Start-Process -FilePath $refresh -ArgumentList '-show' -WindowStyle Hidden -Wait }
}
$result | ConvertTo-Json -Compress
