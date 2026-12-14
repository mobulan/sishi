#Requires -Version 5.1
# Optional, developer only. Installs a checksum-pinned toolchain inside this checkout.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -LiteralPath $PSScriptRoot
$local = Join-Path $root '.tools'
$binary = Join-Path $local 'go\bin\go.exe'
if (Test-Path -LiteralPath $binary -PathType Leaf) {
    & $binary version
    return
}
if (Get-Command 'go.exe' -ErrorAction SilentlyContinue) {
    go version
    return
}
if (Test-Path -LiteralPath (Join-Path $local 'go')) { throw 'An incomplete local Go directory exists. Please review it first.' }
New-Item -ItemType Directory -Path $local -Force | Out-Null
$file = 'go1.27.5.windows-amd64.zip'
$expected = 'd32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847'
$archive = Join-Path $local $file
if (-not (Test-Path -LiteralPath $archive)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://go.dev/dl/$file" -OutFile $archive
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expected) {
    throw 'Go archive checksum mismatch. No files extracted.'
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$local)
& $binary version
