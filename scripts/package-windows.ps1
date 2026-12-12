# Run after cargo build --release and npm --prefix frontend run build.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$stage=Join-Path $root ('.superpowers/package-'+[guid]::NewGuid().ToString('N'))
$payload=Join-Path $stage 'payload'
$files=Join-Path $payload 'dist/local-rust'
$out=Join-Path $root 'releases/xMail-0.2.0-windows-x64.exe'
New-Item -ItemType Directory -Path "$payload/desktop","$files/web-assets/assets","$root/releases" -Force | Out-Null
foreach ($file in 'main.cjs','preload.cjs','package.json') {
    Copy-Item -LiteralPath "$root/desktop/$file" -Destination "$payload/desktop/"
}
Copy-Item -LiteralPath "$root/desktop/node_modules/electron/dist" -Destination "$payload/dist/desktop-runtime" -Recurse
Copy-Item -LiteralPath "$root/server/target/release/multipost.exe" -Destination "$files/Multipost.exe"
Copy-Item -LiteralPath "$root/frontend/dist/index.html" -Destination "$files/web-assets/"
Copy-Item -Path "$root/frontend/dist/assets/*" -Destination "$files/web-assets/assets/"
$zip="$stage\xMail.zip"
[System.IO.Compression.ZipFile]::CreateFromDirectory($payload,$zip,[System.IO.Compression.CompressionLevel]::Optimal,$false)
$id=(Get-FileHash -LiteralPath $zip).Hash.Substring(0,16)
Set-Content -LiteralPath "$stage/Build.cs" -Value ('static class Build { public const string Id="'+$id+'"; }') -Encoding ascii
$csc="$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Windows.Forms.dll "/resource:$zip,xMail.zip" "/out:$stage\xMail.exe" "$PSScriptRoot\XMailLauncher.cs" "$stage\Build.cs"
if ($LASTEXITCODE) {throw 'Failed to build xMail launcher'}
Copy-Item -LiteralPath "$stage/xMail.exe" -Destination $out
$hash=(Get-FileHash $out).Hash
Set-Content -LiteralPath "$out.sha256" -Value ($hash+'  '+[IO.Path]::GetFileName($out)) -Encoding ascii
Write-Output $id
Get-Item $out | Select-Object FullName,Length

