# Local testing (fork): install everything needed to run Pillage First on Windows.
# Run from the repository root:
#   powershell -ExecutionPolicy Bypass -File scripts\local\setup.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
              [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Get-NodeMajor {
  try { return [int]((node --version).TrimStart('v').Split('.')[0]) } catch { return 0 }
}

# 1. Node.js 26 or newer (the repo needs it)
if ((Get-NodeMajor) -lt 26) {
  Write-Host 'Installing Node.js (needs 26 or newer)...'
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw 'winget not found. Install Node.js 26+ from https://nodejs.org and run this again.'
  }
  winget install --id OpenJS.NodeJS --exact --accept-source-agreements --accept-package-agreements
  Refresh-Path
  if ((Get-NodeMajor) -lt 26) {
    throw "Node.js is $(node --version), need 26+. Install it from https://nodejs.org, open a new PowerShell and run this again."
  }
}
Write-Host "Node.js $(node --version), npm $(npm --version)"

# 2. Packages (exactly what package-lock.json says)
Write-Host 'Installing packages (npm ci)...'
npm ci
if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }

# 3. Game graphics
Write-Host 'Copying graphics...'
npm run inject-graphics
if ($LASTEXITCODE -ne 0) { throw 'inject-graphics failed' }

Write-Host ''
Write-Host 'Done. Start the game with:'
Write-Host '  powershell -ExecutionPolicy Bypass -File scripts\local\run.ps1'
