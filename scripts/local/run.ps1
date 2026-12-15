# Local testing (fork): start Pillage First at http://localhost:5173
# Run from the repository root:
#   powershell -ExecutionPolicy Bypass -File scripts\local\run.ps1
# Stop it with Ctrl+C.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

if (-not (Test-Path 'node_modules')) {
  throw 'Packages are missing. Run scripts\local\setup.ps1 first.'
}

# Open the browser once the server has had a few seconds to start
Start-Job { Start-Sleep -Seconds 8; Start-Process 'http://localhost:5173' } | Out-Null
npm run dev --workspace=@pillage-first/web
