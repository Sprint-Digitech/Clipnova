# Start Vocalix Studio on this computer and share it on the internet through a
# Cloudflare Tunnel (free, no account needed).
#
#   powershell -ExecutionPolicy Bypass -File scripts\start-public.ps1
#
# 1. Builds the app (production mode is faster and more stable than "npm run dev")
# 2. Starts it on http://localhost:3000 in a separate window
# 3. Opens a tunnel and prints a public https://....trycloudflare.com link
#
# Keep both windows open while people use the app. The free link changes every
# time you restart; a fixed address needs a (free) Cloudflare account + domain.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$cloudflared = Join-Path $root "bin\cloudflared.exe"
if (-not (Test-Path $cloudflared)) {
    Write-Host "Downloading cloudflared ..."
    New-Item -ItemType Directory -Force -Path (Join-Path $root "bin") | Out-Null
    Invoke-WebRequest -UseBasicParsing -OutFile $cloudflared `
        -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
}

if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {
    Write-Host "Port 3000 is already in use. Close the other app/server (for example 'npm run dev') and run this again." -ForegroundColor Red
    exit 1
}

Write-Host "Building the app (takes about a minute) ..."
npm run build
if ($LASTEXITCODE -ne 0) { throw "Build failed" }

Write-Host "Starting the app on http://localhost:3000 (new window) ..."
Start-Process -FilePath "cmd.exe" -ArgumentList "/k", "title Vocalix Studio server && npm run start" -WorkingDirectory $root

for ($i = 0; $i -lt 60; $i++) {
    if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) { break }
    Start-Sleep -Seconds 1
}

Write-Host ""
Write-Host "Opening the public tunnel. Share the https://....trycloudflare.com link shown below." -ForegroundColor Green
Write-Host "Press Ctrl+C here to stop sharing (then close the server window)." -ForegroundColor Green
Write-Host ""
& $cloudflared tunnel --no-autoupdate --url http://localhost:3000
