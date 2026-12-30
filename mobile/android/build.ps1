# Windows, JDK 17+, Android SDK 36.0.0, Bun. The app is for testing only.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$OutDir,
    [switch]$Stand,
    [ValidateRange(1024, 65535)][int]$StandPort = 3351
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$sdkRoot = (Resolve-Path -LiteralPath $Sdk).ProviderPath
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
$tools = Join-Path $sdkRoot 'build-tools\36.0.0'
$androidJar = Join-Path $sdkRoot 'platforms\android-36\android.jar'
$aapt = Join-Path $tools 'aapt2.exe'
$aligner = Join-Path $tools 'zipalign.exe'
$d8 = Join-Path $tools 'lib\d8.jar'
$signer = Join-Path $tools 'lib\apksigner.jar'
$utf8 = [Text.UTF8Encoding]::new($false)
$package = 'by.net.guildledger.triptrek'
$buildPackage = if ($Stand) { "$package.stand" } else { $package }
if (-not $Stand -and $PSBoundParameters.ContainsKey('StandPort')) { throw '-StandPort requires -Stand' }
$origin = if ($Stand) { "http://localhost:$StandPort" } else { 'https://triptrek.guild-ledger.net.by' }
$file = if ($Stand) { 'TripTrek-Stand.apk' } else { 'TripTrek-Preview.apk' }

function Invoke-TripBuildTool {
    param([string]$Tool, [string[]]$Arguments)
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Tool failed ($LASTEXITCODE): $Tool" }
}

foreach ($path in @($androidJar, $aapt, $aligner, $d8, $signer)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing Android SDK file: $path" }
}
foreach ($tool in @('bun.exe', 'java.exe', 'javac.exe', 'keytool.exe', 'jar.exe')) {
    $null = Get-Command $tool -CommandType Application
}

# One isolated workspace per invocation. Never edit the checked-in manifest or icon.
$work = Join-Path ([IO.Path]::GetTempPath()) ("TripTrek-" + [Guid]::NewGuid().ToString('N'))
foreach ($folder in @('assets', 'classes', 'generated', 'dex')) {
    $null = [IO.Directory]::CreateDirectory((Join-Path $work $folder))
}
Copy-Item -LiteralPath "$PSScriptRoot\res" -Destination "$work\res" -Recurse
$null = [IO.Directory]::CreateDirectory("$work\res\drawable-nodpi")
Copy-Item -LiteralPath "$root\public\icon-maskable-512.png" -Destination "$work\res\drawable-nodpi\triptrek_mark.png"
$manifest = [IO.File]::ReadAllText("$PSScriptRoot\AndroidManifest.xml")
$versionCode = ([xml]$manifest).DocumentElement.GetAttribute('versionCode', 'http://schemas.android.com/apk/res/android')
if ($versionCode -cnotmatch '^[1-9][0-9]{0,9}$' -or [long]$versionCode -gt 2100000000) {
    throw 'Invalid android:versionCode in AndroidManifest.xml'
}
$changes = @{
    'package="by.net.guildledger.triptrek"' = 'package="by.net.guildledger.triptrek.stand"'
    'android:authorities="by.net.guildledger.triptrek.photos"' = 'android:authorities="by.net.guildledger.triptrek.stand.photos"'
    'android:usesCleartextTraffic="false"' = 'android:usesCleartextTraffic="true"'
}
foreach ($key in $changes.Keys) {
    if (-not $manifest.Contains($key)) { throw "Expected manifest attribute missing: $key" }
    if ($Stand) { $manifest = $manifest.Replace($key, $changes[$key]) }
}
if ($Stand) {
    $labels = "$work\res\values\strings.xml"
    [IO.File]::WriteAllText($labels, [IO.File]::ReadAllText($labels).Replace('>TripTrek<','>TripTrek Stand<'), $utf8)
}
[IO.File]::WriteAllText("$work\AndroidManifest.xml", $manifest, $utf8)
$config = "package $package; public final class BuildConfig { public static final String ORIGIN = ""$origin""; public static final int VERSION_CODE = $versionCode; }"
[IO.File]::WriteAllText("$work\generated\BuildConfig.java", $config, $utf8)
Invoke-TripBuildTool 'bun.exe' @('--no-env-file', "$root\mobile\bundle.mjs", "$work\assets\index.html")
if ((Get-Item -LiteralPath "$work\assets\index.html").Length -lt 1) { throw 'Empty client bundle' }
if (@(Get-ChildItem -LiteralPath "$work\assets" -Force).Count -ne 1) { throw 'Unexpected extra client assets' }

Invoke-TripBuildTool $aapt @('compile', '--dir', "$work\res", '-o', "$work\resources.zip")
Invoke-TripBuildTool $aapt @('link', '-o', "$work\unsigned.apk", '-I', $androidJar,
    '--manifest', "$work\AndroidManifest.xml", '--min-sdk-version', '26', '--target-sdk-version', '36',
    '--custom-package', $package, '--java', "$work\generated", '-A', "$work\assets", "$work\resources.zip")
$sources = @(Get-ChildItem -LiteralPath "$PSScriptRoot\src", "$work\generated" -Recurse -File -Filter '*.java' |
    Sort-Object -Property FullName | Select-Object -ExpandProperty FullName)
Invoke-TripBuildTool 'javac.exe' (@('--release', '17', '-encoding', 'UTF-8', '-classpath', $androidJar, '-d', "$work\classes") + $sources)
Invoke-TripBuildTool 'jar.exe' @('--create', '--file', "$work\classes.jar", '-C', "$work\classes", '.')
Invoke-TripBuildTool 'java.exe' @('-cp', $d8, 'com.android.tools.r8.D8', '--release', '--lib', $androidJar, '--min-api', '26',
    '--output', "$work\dex", "$work\classes.jar")
Invoke-TripBuildTool 'jar.exe' @('--update', '--file', "$work\unsigned.apk", '-C', "$work\dex", '.')
Invoke-TripBuildTool $aligner @('-P', '16', '4', "$work\unsigned.apk", "$work\aligned.apk")

# Private preview identity, unrelated to the user's Android/Play signing keys.
# DPAPI limits the stored random password to the current Windows user.
$signDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'TripTrek\PreviewSigning-v1'
$null = [IO.Directory]::CreateDirectory($signDir)
$keystore = Join-Path $signDir 'preview.p12'
$protected = Join-Path $signDir 'preview.dpapi'
$aliasName = 'triptrek-preview'
# Parallel preview and stand builds can both reach their first signing step at once.
for ($attempt = 0; ; $attempt++) {
    try {
        $gate = [IO.File]::Open("$signDir\build.lock", 'OpenOrCreate', 'ReadWrite', 'None')
        break
    } catch [IO.IOException] {
        if ($attempt -ge 60) { throw }
        Start-Sleep -Milliseconds 250
    }
}
try {
    if (-not (Test-Path -LiteralPath $protected)) {
        if (Test-Path -LiteralPath $keystore) { throw 'Missing protected preview password. Existing key left untouched.' }
        $bytes = [byte[]]::new(32)
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $secret = ConvertTo-SecureString -String ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
        [IO.File]::WriteAllText($protected, (ConvertFrom-SecureString $secret), $utf8)
    } else {
        $secret = ConvertTo-SecureString ([IO.File]::ReadAllText($protected))
    }
    $env:TRIPTREK_LOCAL_PREVIEW_SIGN = [Net.NetworkCredential]::new('', $secret).Password
    if (-not (Test-Path -LiteralPath $keystore)) {
        Invoke-TripBuildTool 'keytool.exe' @('-genkeypair', '-keystore', $keystore, '-storetype', 'PKCS12',
            '-storepass:env', 'TRIPTREK_LOCAL_PREVIEW_SIGN', '-alias', $aliasName, '-keyalg', 'RSA', '-keysize', '3072',
            '-validity', '10000', '-dname', 'CN=TripTrek Local Preview')
    }
    Invoke-TripBuildTool 'java.exe' @('--enable-native-access=ALL-UNNAMED', '-jar', $signer, 'sign',
        '--ks', $keystore, '--ks-key-alias', $aliasName, '--ks-pass', 'env:TRIPTREK_LOCAL_PREVIEW_SIGN',
        '--v4-signing-enabled', 'false', '--out', "$work\signed.apk", "$work\aligned.apk")
} finally {
    $env:TRIPTREK_LOCAL_PREVIEW_SIGN = $null
    $gate.Dispose()
}
Invoke-TripBuildTool $aligner @('-c', '-P', '16', '4', "$work\signed.apk")
Invoke-TripBuildTool 'java.exe' @('--enable-native-access=ALL-UNNAMED', '-jar', $signer, 'verify', '--verbose', "$work\signed.apk")
$badging = Invoke-TripBuildTool $aapt @('dump', 'badging', "$work\signed.apk")
foreach ($required in @("package: name='$buildPackage'", "versionCode='$versionCode'", "minSdkVersion:'26'", "targetSdkVersion:'36'")) {
    if (-not ($badging -like "*$required*")) { throw "Invalid APK metadata: $required" }
}
$null = [IO.Directory]::CreateDirectory($output)
$artifact = Join-Path $output $file
Copy-Item -LiteralPath "$work\signed.apk" -Destination $artifact -Force
Get-FileHash -LiteralPath $artifact -Algorithm SHA256 | Format-List Path, Hash
