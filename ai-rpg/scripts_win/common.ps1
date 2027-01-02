# setup.ps1 / play.ps1 / build.ps1 が共通で使う関数。Windows PowerShell 5.1 と PowerShell 7 で動く。
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # 5.1 では進捗表示がダウンロードを大きく遅くする
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

$Script:Root = Split-Path -Parent $PSScriptRoot
$Script:ToolsDir = Join-Path $Root 'tools'
$Script:DownloadDir = Join-Path $Root 'downloads'
$Script:OllamaUrl = 'http://127.0.0.1:11434'

# 取得するバージョンと、公式の配布ページに載っているハッシュ値
$Script:GodotVersion = '4.8-stable'
$Script:GodotBase = "https://github.com/godotengine/godot-builds/releases/download/$GodotVersion"
$Script:GodotZip = "Godot_v${GodotVersion}_win64.exe.zip"
$Script:OllamaVersion = '0.40.26'
$Script:OllamaSetupUrl = "https://github.com/ollama/ollama/releases/download/v$OllamaVersion/OllamaSetup.exe"
$Script:OllamaSetupSha256 = 'c9863bd8abebee1edc956b10513ee80e553e8a9e23c23b3b2ba342e9d4ffcd66'

function Write-Step([string]$Text) { Write-Host ''; Write-Host "== $Text" -ForegroundColor Yellow }
function Write-Good([string]$Text) { Write-Host "  OK  $Text" -ForegroundColor Green }
function Write-Note([string]$Text) { Write-Host "  --  $Text" }
function Write-Bad([string]$Text) { Write-Host "  NG  $Text" -ForegroundColor Red }

function Get-GameModel {
    # 優先順はゲームと同じ: ゲーム内の設定 > config.json
    if ($env:APPDATA) {
        $user = Join-Path $env:APPDATA 'LocalAiRpg/settings.json'
        if (Test-Path -LiteralPath $user) {
            $m = (Get-Content -LiteralPath $user -Raw -Encoding UTF8 | ConvertFrom-Json).model
            if ($m) { return [string]$m }
        }
    }
    return [string](Get-Content -LiteralPath (Join-Path $Root 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json).model
}

# 起動したプログラム自身の終了だけを待つ。Start-Process -Wait は、そこから起動された常駐プログラム（Ollama 本体など）まで待ってしまう。
function Invoke-Program([string]$File, [string[]]$Arguments, [switch]$SameWindow) {
    $p = Start-Process -FilePath $File -ArgumentList $Arguments -NoNewWindow:$SameWindow -PassThru
    $null = $p.Handle   # 5.1 では、先に読んでおかないと ExitCode が空になる
    $p.WaitForExit()
    return $p.ExitCode
}

function Get-VerifiedFile([string]$Url, [string]$Path, [string]$Algorithm, [string]$Expected) {
    if (Test-Path -LiteralPath $Path) {
        if ((Get-FileHash -LiteralPath $Path -Algorithm $Algorithm).Hash -eq $Expected) { return }
        Remove-Item -LiteralPath $Path
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path) | Out-Null
    Write-Note "ダウンロード: $Url"
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Path
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm $Algorithm).Hash
    if ($actual -ne $Expected) {
        Remove-Item -LiteralPath $Path
        throw "ハッシュ値が公式の値と一致しません: $Url"
    }
}

function Get-GodotHash([string]$FileName) {
    $sums = Join-Path $DownloadDir 'SHA512-SUMS.txt'
    New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null
    if (-not (Test-Path -LiteralPath $sums)) { Invoke-WebRequest -UseBasicParsing -Uri "$GodotBase/SHA512-SUMS.txt" -OutFile $sums }
    foreach ($line in Get-Content -LiteralPath $sums) {
        $parts = $line -split '\s+', 2
        if ($parts.Count -eq 2 -and $parts[1].Trim() -eq $FileName) { return $parts[0] }
    }
    throw "公式のハッシュ一覧に $FileName がありません"
}

# このプロジェクトの tools フォルダに置いたポータブル版を使う。-Console は終了を待てる版。
function Get-Godot([switch]$Console) {
    $suffix = if ($Console) { '_console' } else { '' }
    $exe = Join-Path $ToolsDir "godot/Godot_v${GodotVersion}_win64$suffix.exe"
    if (Test-Path -LiteralPath $exe) { return $exe }
    return $null
}

function Install-Godot {
    $zip = Join-Path $DownloadDir $GodotZip
    Get-VerifiedFile "$GodotBase/$GodotZip" $zip 'SHA512' (Get-GodotHash $GodotZip)
    Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $ToolsDir 'godot') -Force
}

function Get-Ollama {
    $cmd = Get-Command ollama -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    if ($env:LOCALAPPDATA) {
        $exe = Join-Path $env:LOCALAPPDATA 'Programs/Ollama/ollama.exe'
        if (Test-Path -LiteralPath $exe) { return $exe }
    }
    return $null
}

function Install-Ollama {
    $setup = Join-Path $DownloadDir 'OllamaSetup.exe'
    Get-VerifiedFile $OllamaSetupUrl $setup 'SHA256' $OllamaSetupSha256
    Write-Note 'いまのユーザー用にインストールします（管理者権限は不要）'
    $code = Invoke-Program $setup @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
    if ($code -ne 0) { throw "Ollama のインストーラーが終了コード $code で終わりました。$setup を手で実行してください。" }
}

function Get-OllamaVersion {
    try { return [string](Invoke-RestMethod -Uri "$OllamaUrl/api/version" -TimeoutSec 3).version } catch { return $null }
}

# 動いている Ollama があればそれを使い、なければ起動する
function Start-OllamaService {
    $v = Get-OllamaVersion
    if ($v) { return $v }
    $exe = Get-Ollama
    if (-not $exe) { return $null }
    $app = Join-Path (Split-Path -Parent $exe) 'ollama app.exe'
    if (Test-Path -LiteralPath $app) { Start-Process -FilePath $app -ArgumentList 'hidden' -WindowStyle Hidden }
    else { Start-Process -FilePath $exe -ArgumentList 'serve' -WindowStyle Hidden }
    foreach ($i in 1..30) {
        Start-Sleep -Seconds 1
        $v = Get-OllamaVersion
        if ($v) { return $v }
    }
    return $null
}

function Get-OllamaModels {
    $tags = Invoke-RestMethod -Uri "$OllamaUrl/api/tags" -TimeoutSec 10
    return @($tags.models | ForEach-Object { $_.name })
}

function Test-HasModel([string]$Model) {
    if ($Model -notlike '*:*') { $Model = "${Model}:latest" }
    return (Get-OllamaModels) -contains $Model
}

# 5.1 は文字コードを取り違えることがあるので、送受信とも UTF-8 のバイト列で扱う
function Invoke-Chat([string]$Model, [string]$Prompt, $Format) {
    $body = @{ model = $Model; stream = $false; think = $false; messages = @(@{ role = 'user'; content = $Prompt }); options = @{ num_predict = 200; temperature = 0.3 } }
    if ($Format) { $body.format = $Format }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 12))
    $r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$OllamaUrl/api/chat" -ContentType 'application/json' -Body $bytes -TimeoutSec 600
    $text = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
    return ($text | ConvertFrom-Json)
}

function Test-ModelOutput([string]$Model) {
    $a = Invoke-Chat $Model '日本語で一文だけ、夜の城下町の様子を書いてください。' $null
    $line = ([string]$a.message.content).Trim()
    if ($line -notmatch '[\u3041-\u30ff]') { throw "日本語の応答になりませんでした: $line" }
    Write-Good "日本語の応答: $line"
    $schema = @{ type = 'object'; properties = @{ name = @{ type = 'string' }; skill = @{ type = 'string'; enum = @('shadow_step', 'swim') } }; required = @('name', 'skill') }
    $b = Invoke-Chat $Model '影から影に渡れる若者に名前を付け、力を skill から選んで、JSONで返してください。' $schema
    $json = [string]$b.message.content | ConvertFrom-Json
    if (-not $json.name -or @('shadow_step', 'swim') -notcontains $json.skill) { throw "JSONの形が違います: $($b.message.content)" }
    Write-Good "JSON出力: name=$($json.name) skill=$($json.skill)"
    if ($b.eval_duration -gt 0) { Write-Note ('生成の速さ: 毎秒 {0:N0} トークン' -f ($b.eval_count / ($b.eval_duration / 1e9))) }
}
