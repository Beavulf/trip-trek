# Подготовка одного релиза в рабочем дереве сайта. На сервер ничего не отправляет.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$Apk
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$tools = Join-Path $Sdk 'build-tools\36.0.0'
$source = (Resolve-Path -LiteralPath $Apk).ProviderPath
$folder = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\release'))
$index = Join-Path $folder 'android.json'
$dest = Join-Path $folder 'TripTrek.apk'

# Отпечаток публичного сертификата ранее выданного Preview 17. Смена подписи
# потребовала бы удаления приложения вместе с несинхронизированными данными.
$expected = '5220e4b0977f12dff690fc891b1b9e17f45d14c27eefc0d58039a910b122cf63'
$certs = & java.exe --enable-native-access=ALL-UNNAMED -jar "$tools\lib\apksigner.jar" verify --print-certs $source
if ($LASTEXITCODE -ne 0 -or $certs -notcontains "Signer #1 certificate SHA-256 digest: $expected") {
    throw 'Invalid signature or different Android signing key'
}
$info = & "$tools\aapt2.exe" dump badging $source
if ($LASTEXITCODE -ne 0 -or $info[0] -notmatch "^package: name='by\.net\.guildledger\.triptrek' versionCode='([0-9]+)' versionName='([0-9A-Za-z._-]{1,48})'") {
    throw 'Only TripTrek Preview can be distributed'
}
$code = [int]$Matches[1]
$version = $Matches[2]
if ($info -notcontains "minSdkVersion:'26'") { throw 'Review Android minimum version in the download UI' }
$hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
if (Test-Path -LiteralPath $index) {
    $previous = Get-Content -Raw -Encoding utf8 -LiteralPath $index | ConvertFrom-Json
    if ($code -lt $previous.code -or ($code -eq $previous.code -and $hash -ne $previous.sha256)) {
        throw 'Increase versionCode before replacing the published APK'
    }
}
$null = [IO.Directory]::CreateDirectory($folder)
Copy-Item -LiteralPath $source -Destination $dest -Force
if ((Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $hash) { throw 'APK changed while copying' }
$meta = [ordered]@{code=$code;version=$version;bytes=(Get-Item -LiteralPath $dest).Length;sha256=$hash}
[IO.File]::WriteAllText($index, ($meta | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
$meta
