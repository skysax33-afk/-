<#
.SYNOPSIS
  初回の準備。Godot（ポータブル版）・Ollama・学習済みモデルをそろえ、動くことを確かめる。
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\setup.ps1
  powershell -ExecutionPolicy Bypass -File .\setup.ps1 -Model qwen3.5:9b
#>
param([string]$Model = '')
. (Join-Path $PSScriptRoot 'scripts_win/common.ps1')

if ($env:OS -ne 'Windows_NT') { Write-Bad 'このスクリプトは Windows 用です。'; exit 1 }
if (-not $Model) { $Model = Get-GameModel }
if ($Model -like '*cloud') { Write-Bad "$Model はインターネット上で動くモデルです。このゲームでは、PCの中で動くモデルだけを使えます。"; exit 1 }

Write-Step '環境を調べています'
if (-not [Environment]::Is64BitOperatingSystem) { Write-Bad 'Windows x64 が必要です。'; exit 1 }
Write-Good "Windows $([Environment]::OSVersion.Version) / PowerShell $($PSVersionTable.PSVersion)"
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi) { Write-Good "GPU: $((& $smi.Source --query-gpu=name,memory.total,driver_version --format=csv,noheader | Select-Object -First 1))" }
else { Write-Note 'NVIDIA GPU が見つかりません。CPU でも動きますが、生成に数分かかります。' }
$modelDir = if ($env:OLLAMA_MODELS) { $env:OLLAMA_MODELS } else { $env:USERPROFILE }
foreach ($d in @($Root, $modelDir) | ForEach-Object { (Split-Path -Qualifier $_).TrimEnd(':') } | Select-Object -Unique) {
    $drive = Get-PSDrive -Name $d
    $free = [math]::Round($drive.Free / 1GB, 1)
    if ($free -lt 12) { Write-Note "${d}: の空きは $free GB です。Godot・Ollama・モデルで合計 10GB ほど使います。" }
    else { Write-Good "${d}: の空きは $free GB" }
}

Write-Step "Godot $GodotVersion（ポータブル版）"
if (Get-Godot) { Write-Good '導入済み' }
else { Install-Godot; Write-Good "tools\godot に置きました" }

Write-Step 'Ollama'
if (Get-Ollama) { Write-Good '導入済みのものを使います' }
else { Install-Ollama; Write-Good "Ollama $OllamaVersion を入れました" }
$version = Start-OllamaService
if (-not $version) { Write-Bad 'Ollama を起動できませんでした。スタートメニューから Ollama を起動し、もう一度実行してください。'; exit 1 }
Write-Good "起動を確認（$OllamaUrl、バージョン $version）"

Write-Step "学習済みモデル $Model"
if (Test-HasModel $Model) { Write-Good '取得済み' }
else {
    Write-Note '取得します（qwen3.5:4b は約3.4GB）。途中で止まっても、もう一度実行すれば続きから進みます。'
    & (Get-Ollama) pull $Model
    if ($LASTEXITCODE -ne 0 -or -not (Test-HasModel $Model)) { Write-Bad 'モデルを取得できませんでした。ネットワークを確かめて、もう一度実行してください。'; exit 1 }
    Write-Good '取得しました'
}
Write-Note '応答を確かめています（はじめの1回はモデルの読み込みで長くかかります）'
Test-ModelOutput $Model

Write-Step 'ゲームの準備'
$p = Start-Process -FilePath (Get-Godot -Console) -ArgumentList '--headless', '--path', "`"$Root`"", '--import' -NoNewWindow -PassThru -Wait
if ($p.ExitCode -ne 0) { Write-Bad "Godot の読み込みが終了コード $($p.ExitCode) で終わりました。"; exit 1 }
Write-Good '素材を読み込みました'

Write-Host ''
Write-Host '準備ができました。次のコマンドで遊べます（ここからはインターネット不要）:' -ForegroundColor Green
Write-Host '  powershell -ExecutionPolicy Bypass -File .\play.ps1'
