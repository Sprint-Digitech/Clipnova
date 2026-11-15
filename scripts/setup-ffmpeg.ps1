# Downloads FFmpeg + FFprobe (gyan.dev "essentials" build, includes libass and libx264)
# into .\bin, where the app expects them (FFMPEG_PATH / FFPROBE_PATH in .env).
#
#   powershell -ExecutionPolicy Bypass -File scripts\setup-ffmpeg.ps1
#
# The binaries are not stored in git because each is larger than GitHub's 100 MB limit.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$bin = Join-Path $root "bin"
$url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip"
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("ffmpeg_" + [guid]::NewGuid().ToString("N"))
$zip = "$tmp.zip"

if ((Test-Path (Join-Path $bin "ffmpeg.exe")) -and (Test-Path (Join-Path $bin "ffprobe.exe"))) {
    Write-Host "FFmpeg is already installed in $bin"
    exit 0
}

New-Item -ItemType Directory -Force -Path $bin | Out-Null
Write-Host "Downloading $url ..."
Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing

Write-Host "Extracting ..."
Expand-Archive -Path $zip -DestinationPath $tmp -Force
foreach ($exe in @("ffmpeg.exe", "ffprobe.exe")) {
    $found = Get-ChildItem -Path $tmp -Recurse -Filter $exe | Select-Object -First 1
    if (-not $found) { throw "$exe not found in the downloaded archive" }
    Copy-Item $found.FullName (Join-Path $bin $exe) -Force
}

Remove-Item $zip -Force
Remove-Item $tmp -Recurse -Force
& (Join-Path $bin "ffmpeg.exe") -hide_banner -version | Select-Object -First 1
Write-Host "Done: FFmpeg installed in $bin"
