#Requires -Version 5.1
# Check the finished archive independently of the code that assembled it.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Archive)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$version = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '../package.json') | ConvertFrom-Json).version
$zip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Archive).Path)
try {
    $root = '四时-macOS/四时.app/Contents/'
    foreach ($file in 'Info.plist','MacOS/Sishi','Resources/Sishi.icns','_CodeSignature/CodeResources') {
        $entry = $zip.GetEntry($root + $file)
        if (-not $entry -or $entry.Length -eq 0) { throw "Missing macOS app file: $root$file" }
    }
    $plist = [Xml.XmlDocument]::new()
    $plist.XmlResolver = $null
    $stream = $zip.GetEntry($root + 'Info.plist').Open()
    try { $plist.Load($stream) } finally { $stream.Dispose() }
    $expected = @{
        CFBundleIdentifier = 'io.github.mobulan.sishi'
        CFBundleName = '四时'
        CFBundleDisplayName = '四时'
        CFBundlePackageType = 'APPL'
        CFBundleExecutable = 'Sishi'
        CFBundleIconFile = 'Sishi.icns'
        CFBundleShortVersionString = $version
        CFBundleVersion = $version
        LSMinimumSystemVersion = '13.0'
    }
    foreach ($key in $expected.Keys) {
        $values = $plist.SelectNodes("/plist/dict/key[.='$key']/following-sibling::*[1][self::string]")
        if ($values.Count -ne 1 -or $values[0].InnerText -cne $expected[$key]) {
            throw "Invalid macOS Info.plist: expected $key = $($expected[$key])"
        }
    }
    Write-Output "Verified 四时.app $version in $Archive"
} finally {
    $zip.Dispose()
}
