#Requires -Version 5.1
[CmdletBinding()]
param([switch]$WithSource)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
function Confirm-ToolSuccess([string]$Activity) {
    if ($LASTEXITCODE -ne 0) { throw "$Activity failed with status $LASTEXITCODE" }
}
function New-CheckedPackage([string]$Destination, [string[]]$Files) {
    foreach ($file in $Files) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing $file" }
    }
    Compress-Archive -LiteralPath $Files -DestinationPath $Destination -CompressionLevel Optimal -Force
    $bundle = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $Destination).Path)
    try {
        $expected = @($Files | ForEach-Object { [IO.Path]::GetFileName($_) } | Sort-Object)
        $actual = @($bundle.Entries | ForEach-Object { $_.FullName } | Sort-Object)
        if ($actual.Count -ne $expected.Count -or (Compare-Object $expected $actual)) {
            throw "Unexpected contents in $Destination"
        }
    } finally {
        $bundle.Dispose()
    }
}

$oldPath = $env:PATH
$oldArch = $env:GOARCH
$oldOS = $env:GOOS
Push-Location -LiteralPath (Split-Path -LiteralPath $PSScriptRoot)
try {
    if (Test-Path -LiteralPath '.tools/go/bin/go.exe') {
        $env:PATH = "$(Get-Location)\.tools\go\bin;$env:PATH"
    }
    $env:GOARCH = 'amd64'
    $env:GOOS = 'windows'
    $version = (Get-Content -Raw -Encoding UTF8 -LiteralPath 'package.json' | ConvertFrom-Json).version
    $dist = "dist/四时-$version"
    if (-not (Test-Path -LiteralPath 'node_modules/esbuild/bin/esbuild')) {
        npm.cmd ci --ignore-scripts --no-audit --no-fund
        Confirm-ToolSuccess 'npm ci'
    }
    go test ./...
    Confirm-ToolSuccess 'go test'
    go vet ./...
    Confirm-ToolSuccess 'go vet'
    npm.cmd test
    Confirm-ToolSuccess 'JS tests'
    npm.cmd run build:portable
    Confirm-ToolSuccess 'HTML & PWA build'
    go run github.com/tc-hib/go-winres@v0.3.3 simply --arch amd64 --manifest gui --icon dist/brand.png --product-version "$version.0" --file-version "$version.0" --file-description '四时 · 永久投资组合' --product-name '四时' --original-filename '四时.exe'
    Confirm-ToolSuccess 'Windows resources'
    go build -trimpath -buildvcs=false -ldflags '-s -w -H=windowsgui' -o '四时.exe' .
    Confirm-ToolSuccess 'Windows GUI build'
    $fileVersion = (Get-Item -LiteralPath '四时.exe').VersionInfo.FileVersion
    if ($fileVersion -ne "$version.0") { throw 'Unexpected application version' }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    # Explicit file lists. No recursive copying from the workspace or data folder.
    $share = @('四时.exe','dist/四时随身版.html','docs/快速上手.txt','THIRD_PARTY_NOTICES.txt')
    $static = @('index.html','app.webmanifest','sw.js','icon.svg','icon-180.png','icon-192.png','icon-512.png','maskable.png') |
        ForEach-Object { "dist/portable/$_" }
    New-CheckedPackage "$dist-通用分享包.zip" $share
    New-CheckedPackage "$dist-PWA.zip" $static
    # Ad-hoc signing seals the complete bundle on Windows. No Apple credentials.
    $signer = '.tools/apple-codesign-0.29.0-x86_64-pc-windows-msvc/rcodesign.exe'
    if (-not (Test-Path -LiteralPath $signer)) {
        New-Item -ItemType Directory -Force -Path '.tools' | Out-Null
        $archive = '.tools/apple-codesign-0.29.0.zip'
        if (-not (Test-Path -LiteralPath $archive)) {
            Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/apple-codesign-0.29.0-x86_64-pc-windows-msvc.zip' -OutFile $archive
        }
        if ((Get-FileHash -LiteralPath $archive).Hash -ne '54bb500e2da7a8de02fcae0f331d1cac6e6d7173b4281042ff9c528ba3159aaa') {
            throw 'apple-codesign archive checksum mismatch'
        }
        Expand-Archive -LiteralPath $archive -DestinationPath '.tools'
    }
    if ((Get-FileHash -LiteralPath $signer).Hash -ne '4763d9e8a66a01a5cff91ad77071ec8a7032f2ebd103ba78fccddab397bb5dea') {
        throw 'rcodesign checksum mismatch'
    }
    go run ./scripts/macbundle "$dist-macOS分享包.zip" $version $signer
    Confirm-ToolSuccess 'macOS Universal 2 build and zip'
    & "$PSScriptRoot/check-macos.ps1" -Archive "$dist-macOS分享包.zip"
    if ($WithSource) {
        $dirty = git status --porcelain
        Confirm-ToolSuccess 'git status'
        if ($dirty) { throw 'Commit the reviewed source before packaging HEAD or omit -WithSource.' }
        $sourceFiles = git -c core.quotepath=false ls-tree -r --name-only HEAD
        Confirm-ToolSuccess 'git ls-tree'
        if ($sourceFiles -match '(^|/)(data|private|dist|output|node_modules|\.local|\.tools)/|\.(xls\w*|exe|csv|zip|bak)$' -or
            $sourceFiles -match '分享地址\.md$' -or
            ($sourceFiles | Where-Object { $_ -match '\.json$' -and $_ -notin @('package.json','package-lock.json') })) {
            throw 'Review private or generated files in HEAD before distribution'
        }
        git archive --format=zip "--output=$dist-源码.zip" HEAD
        Confirm-ToolSuccess 'git archive'
    }
    $artifacts = @('四时.exe','dist/四时随身版.html',"$dist-通用分享包.zip","$dist-macOS分享包.zip","$dist-PWA.zip")
    if ($WithSource) { $artifacts += "$dist-源码.zip" }
    $hashes = foreach ($item in $artifacts) {
        $sha = Get-FileHash -LiteralPath $item -Algorithm SHA256
        "$($sha.Hash)  $item"
    }
    [IO.File]::WriteAllLines((Join-Path (Get-Location) 'dist/SHA256SUMS.txt'), [string[]]$hashes, [Text.UTF8Encoding]::new($false))
    $hashes
} finally {
    Pop-Location
    $env:PATH = $oldPath
    $env:GOARCH = $oldArch
    $env:GOOS = $oldOS
}
