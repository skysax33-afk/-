<#
.SYNOPSIS
  Windows 用の実行ファイル build\windows\LocalAiRpg.exe を作る。
  書き出しテンプレート（約1.3GB）を、はじめの1回だけ公式配布元から取得する。
#>
. (Join-Path $PSScriptRoot 'scripts_win/common.ps1')

if ($env:OS -ne 'Windows_NT') { Write-Bad 'このスクリプトは Windows 用です。'; exit 1 }
if (-not (Get-Godot)) { Write-Bad '先に setup.ps1 を実行してください。'; exit 1 }

Write-Step '書き出しテンプレート'
$dir = Join-Path $env:APPDATA ('Godot/export_templates/' + $GodotVersion.Replace('-', '.'))
if (Test-Path -LiteralPath (Join-Path $dir 'windows_release_x86_64.exe')) { Write-Good '導入済み' }
else {
    $name = "Godot_v${GodotVersion}_export_templates.tpz"
    $tpz = Join-Path $DownloadDir $name
    Get-VerifiedFile "$GodotBase/$name" $tpz 'SHA512' (Get-GodotHash $name)
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($tpz)
    try {
        foreach ($e in $zip.Entries) {
            if ($e.Name -match '^(windows_.*x86_64.*\.exe|version\.txt)$') { [IO.Compression.ZipFileExtensions]::ExtractToFile($e, (Join-Path $dir $e.Name), $true) }
        }
    }
    finally { $zip.Dispose() }
    Write-Good 'Windows 用のテンプレートを入れました'
}

Write-Step '書き出し'
$out = Join-Path $Root 'build/windows'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$exe = Join-Path $out 'LocalAiRpg.exe'
$p = Start-Process -FilePath (Get-Godot -Console) -ArgumentList '--headless', '--path', "`"$Root`"", '--export-release', '"Windows Desktop"', "`"$exe`"" -NoNewWindow -PassThru -Wait
if ($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $exe)) { Write-Bad "書き出しに失敗しました（終了コード $($p.ExitCode)）。"; exit 1 }
Copy-Item -LiteralPath (Join-Path $Root 'config.json') -Destination $out -Force
Write-Good "できました: $exe"
