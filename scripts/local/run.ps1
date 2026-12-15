# Local testing (fork): start Pillage First at http://localhost:5173
# Run from the repository root:
#   powershell -ExecutionPolicy Bypass -File scripts\local\run.ps1
# Stop it with Ctrl+C.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

# Node.js may have been installed after this PowerShell window was opened:
# reload PATH from the registry and add the usual install folders.
function Refresh-Path {
  $paths = @(
    [Environment]::GetEnvironmentVariable('Path', 'Machine'),
    [Environment]::GetEnvironmentVariable('Path', 'User'),
    (Join-Path $env:ProgramFiles 'nodejs'),
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs'),
    (Join-Path $env:APPDATA 'npm')
  )
  $env:Path = ($paths | Where-Object { $_ }) -join ';'
}
Refresh-Path

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw 'Node.js/npm not found. Run scripts\local\setup.ps1 first (it installs Node.js 26+), or install it from https://nodejs.org.'
}

if (-not (Test-Path 'node_modules')) {
  throw 'Packages are missing. Run scripts\local\setup.ps1 first.'
}

# Open the browser once the server has had a few seconds to start
Start-Job { Start-Sleep -Seconds 8; Start-Process 'http://localhost:5173' } | Out-Null
npm run dev --workspace=@pillage-first/web
