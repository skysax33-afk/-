<#
.SYNOPSIS
  Ollama が止まっていれば起動し、ゲームを始める。インターネットは使わない。
#>
. (Join-Path $PSScriptRoot 'scripts_win/common.ps1')

if ($env:OS -ne 'Windows_NT') { Write-Bad 'このスクリプトは Windows 用です。'; exit 1 }
$version = Start-OllamaService
if (-not $version) {
    Write-Bad 'Ollama を起動できませんでした。先に setup.ps1 を実行してください。'
    Write-Note 'セーブデータの続きは、Ollama がなくても遊べます。そのままゲームを起動します。'
}
else {
    Write-Good "Ollama $version"
    $model = Get-GameModel
    if (Test-HasModel $model) { Write-Good "モデル $model" }
    else { Write-Bad "モデル $model がありません。setup.ps1 を実行するか、ollama pull $model で取得してください。" }
}

$build = Join-Path $Root 'build/windows/LocalAiRpg.exe'
if (Test-Path -LiteralPath $build) { Start-Process -FilePath $build -WorkingDirectory (Split-Path -Parent $build) }
elseif (Get-Godot) { Start-Process -FilePath (Get-Godot) -ArgumentList '--path', "`"$Root`"" }
else { Write-Bad 'Godot が見つかりません。先に setup.ps1 を実行してください。'; exit 1 }
