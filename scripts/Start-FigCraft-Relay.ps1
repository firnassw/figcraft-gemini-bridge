<#
.SYNOPSIS
  Menyalakan sesi FigCraft -> Gemini Web lewat relay Cloudflare, satu klik.

  Urutan nyala bersih (wajib, terbukti 2026-12-23):
    1. FigCraft (--control 7979)
    2. supergateway (127.0.0.1, streamableHttp, stateful)
    3. relay client (WebSocket keluar ke relay Cloudflare)

  Alamat relay tetap dan connector Gemini cukup dibuat sekali, jadi
  Start berikutnya tidak mengubah apa pun di Gemini. Stop pakai
  Stop-FigCraft-Relay.bat. FigCraft sengaja dibiarkan terbuka.

  Pagar satu dokumen: sesudah FigCraft terbuka, Start menampilkan
  daftar dokumennya dan kamu pilih satu. Supergateway lalu menjalankan
  client/mcp-guard.mjs, yang memaksa semua tool ke dokumen itu dan
  menolak perintah yang bisa keluar darinya.

  Kalau supergateway mati/restart di tengah sesi, edit Gemini putus.
  Jangan nyalakan supergateway saja: Stop, lalu Start lagi dari awal
  supaya urutannya bersih.

.PARAMETER FigCraftDir
  Folder instalasi FigCraft (berisi figcraft.exe dan figcraft-cli.exe).
  Kosongkan untuk pencarian otomatis. Bisa juga lewat env FIGCRAFT_DIR
  atau field "figCraftDir" di client\relay-client.config.json.

.PARAMETER AllowedDocument
  Lewati pilihan: nama dokumen yang sedang terbuka, id-nya, atau link
  figcraft://file/<id>. Bisa juga lewat env FIGCRAFT_ALLOWED_DOCUMENT.
  Id berubah tiap FigCraft dibuka, jadi nama lebih awet.
#>
[CmdletBinding()]
param(
    [string]$FigCraftDir = $env:FIGCRAFT_DIR,
    [int]$ControlPort = 7979,
    [string]$AllowedDocument = $env:FIGCRAFT_ALLOWED_DOCUMENT
)

$ErrorActionPreference = 'Stop'

# Versi supergateway dipin: npx tidak mengambil versi terbaru diam-diam
# (risiko supply chain + perubahan perilaku). Naikkan hanya setelah diuji.
$SupergatewayVersion = '4.5.0'
# Sesi MCP stateful: 30 menit.
$SessionTimeoutMs = 1800000

$Root = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $Root '.runtime'
$PidFile = Join-Path $RuntimeDir 'processes.json'
$ConfigFile = Join-Path $Root 'client\relay-client.config.json'
$RuntimeFiles = @(
    'processes.json', 'supergateway.log', 'supergateway.err.log',
    'relay-client.log', 'relay-client.err.log',
    'run-supergateway.cmd', 'figcraft-mcp.cmd'
)

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Warn2([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }

function Get-PortOwner([int]$Port) {
    $c = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if (-not $c) { return $null }
    return Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
}

function Test-PortListening([int]$Port) {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

# Path FigCraft dirangkai ke file .cmd sementara, jadi karakter yang bisa
# menyisipkan perintah shell ditolak mentah-mentah. Spasi tetap boleh
# (mis. C:\Program Files\...).
function Test-SafeFigCraftDir([string]$Dir) {
    if (-not $Dir) { return $false }
    if ($Dir -match '["%&^<>|`$\r\n]') { return $false }
    if (-not (Test-Path -LiteralPath $Dir -PathType Container)) { return $false }
    return (Test-Path -LiteralPath (Join-Path $Dir 'figcraft.exe')) -and
           (Test-Path -LiteralPath (Join-Path $Dir 'figcraft-cli.exe'))
}

function Find-FigCraft([string]$PreferredDir) {
    $candidates = @()
    if ($PreferredDir) { $candidates += $PreferredDir }
    $candidates += @(
        (Join-Path $env:LOCALAPPDATA 'Programs\ArtCraft\FigCraft'),
        (Join-Path $env:LOCALAPPDATA 'Programs\FigCraft'),
        'C:\Program Files\ArtCraft\FigCraft',
        'C:\Program Files\FigCraft',
        'C:\Program Files (x86)\ArtCraft\FigCraft',
        'C:\Program Files (x86)\FigCraft'
    )
    foreach ($dir in $candidates) {
        if (Test-SafeFigCraftDir $dir) { return $dir }
    }
    $app = Get-Command figcraft.exe -ErrorAction SilentlyContinue
    $cli = Get-Command figcraft-cli.exe -ErrorAction SilentlyContinue
    if ($app -and $cli) {
        $dir = Split-Path -Parent $app.Source
        if (Test-SafeFigCraftDir $dir) { return $dir }
    }
    return $null
}

function Get-ProcessIdentity([int]$ProcessId) {
    $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $p) { return $null }
    return [ordered]@{
        pid       = $ProcessId
        name      = $p.ProcessName
        startedAt = $p.StartTime.ToString('o')
    }
}

function Save-ProcessRecord($Record) {
    # Catatan proses TIDAK berisi token, password, atau path lokal.
    $Record | ConvertTo-Json -Depth 4 | Set-Content -Path $PidFile -Encoding UTF8
}

# Proses dari catatan hanya dianggap milik kita bila nama + waktu mulai
# cocok. PID yang sudah dipakai ulang proses lain tidak disentuh.
function Test-RecordedProcessAlive($Entry) {
    if (-not $Entry -or -not $Entry.pid -or -not $Entry.name -or -not $Entry.startedAt) {
        return $false
    }
    $proc = Get-Process -Id ([int]$Entry.pid) -ErrorAction SilentlyContinue
    if (-not $proc) { return $false }
    $recordedStart = [datetime]::Parse($Entry.startedAt)
    $driftSeconds = [math]::Abs(($proc.StartTime - $recordedStart).TotalSeconds)
    return ($proc.ProcessName -eq $Entry.name) -and ($driftSeconds -le 5)
}

function Stop-VerifiedTree($Entry, [string]$Label) {
    if (-not (Test-RecordedProcessAlive $Entry)) { return }
    & taskkill.exe /PID ([int]$Entry.pid) /T /F 2>$null | Out-Null
    Write-Host "    $Label lama dimatikan."
}

function Remove-RuntimeFiles {
    foreach ($name in $RuntimeFiles) {
        Remove-Item (Join-Path $RuntimeDir $name) -Force -ErrorAction SilentlyContinue
    }
}

# Tampilkan ekor log untuk diagnosis. Path MCP lokal disensor; token dan
# password memang tidak pernah ditulis client ke log.
function Show-RedactedLog([string]$Path, [string]$LocalPath) {
    if (-not (Test-Path $Path)) { return }
    Get-Content $Path -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object {
        $line = $_
        if ($LocalPath) { $line = $line.Replace($LocalPath, '/mcp-<disensor>') }
        Write-Host "    $line"
    }
}

# Dokumen yang sedang terbuka di FigCraft: { id, name, dirty }.
function Get-OpenDocuments {
    $json = & node.exe (Join-Path $Root 'client\list-documents.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Daftar dokumen FigCraft tidak bisa dibaca. Pesannya ada di atas.' }
    return @(($json | ConvertFrom-Json).documents)
}

# $Wanted: id, link, atau nama. Kosong = tanya user.
function Select-Document([string]$Wanted) {
    $Wanted = $Wanted.Trim()
    if ($Wanted) {
        $id = $Wanted -replace '^figcraft://file/', ''
        $docs = @(Get-OpenDocuments)
        $found = @($docs | Where-Object { [string]$_.id -eq $id })
        if (-not $found) { $found = @($docs | Where-Object { $_.name -eq $Wanted }) }
        if ($found.Count -eq 1) { return $found[0] }
        if ($found.Count -gt 1) { throw "Ada $($found.Count) dokumen terbuka bernama '$Wanted'. Tutup salah satu, atau Start tanpa parameter dan pilih nomornya." }
        throw "Dokumen '$Wanted' tidak sedang terbuka di FigCraft. Buka dulu dokumennya, lalu Start lagi."
    }
    while ($true) {
        $docs = @(Get-OpenDocuments)
        Write-Host ''
        for ($i = 0; $i -lt $docs.Count; $i++) {
            $note = if ($docs[$i].dirty) { '  (ada perubahan belum disimpan)' } else { '' }
            Write-Host "      $($i + 1). $($docs[$i].name)$note"
        }
        if ($docs.Count -eq 0) { Write-Host '      (belum ada dokumen terbuka)' }
        $answer = (Read-Host '    Nomor dokumen (belum ada di daftar? buka di FigCraft, lalu Enter)').Trim()
        if (-not $answer) { continue }
        $number = 0
        if ([int]::TryParse($answer, [ref]$number) -and $number -ge 1 -and $number -le $docs.Count) {
            return $docs[$number - 1]
        }
        Write-Warn2 "Ketik angka 1 sampai $($docs.Count)."
    }
}

Write-Host '============================================================'
Write-Host ' FigCraft -> Gemini Web (relay Cloudflare)'
Write-Host '============================================================'
Write-Warn2 'Pagar satu dokumen aktif: Gemini hanya boleh menyentuh'
Write-Warn2 'dokumen yang kamu pilih di bawah. Tetap file dummy saja'
Write-Warn2 'sampai tes batas akses A/B lolos di mesin ini.'

# --- Setup sekali harus sudah selesai: config client wajib ada ---
Write-Step 'Cek config client'
if (-not (Test-Path $ConfigFile)) {
    Write-Host ''
    Write-Host 'Setup belum selesai: client\relay-client.config.json belum ada.' -ForegroundColor Red
    Write-Host 'Klik Setup-FigCraft-Relay.bat sekali (deploy relay + config'
    Write-Host 'otomatis), lalu Start lagi.'
    exit 1
}
try {
    $config = Get-Content $ConfigFile -Raw | ConvertFrom-Json
} catch {
    Write-Host 'client\relay-client.config.json tidak valid JSON. Perbaiki dulu, lalu Start lagi.' -ForegroundColor Red
    exit 1
}
foreach ($field in @('relayUrl', 'clientToken', 'localMcpUrl')) {
    $value = [string]$config.$field
    if (-not $value -or $value -match 'ISI-|SUBDOMAIN-KAMU|PATH-RAHASIA') {
        Write-Host "Setup belum selesai: field '$field' di config belum diisi." -ForegroundColor Red
        Write-Host 'Isi sesuai Langkah 2 di README. Nilai config tidak ditampilkan di sini.'
        exit 1
    }
}

# Port + path supergateway diambil dari localMcpUrl config, supaya yang
# dinyalakan selalu sama persis dengan yang dituju relay client.
try { $localUri = [uri]$config.localMcpUrl } catch {
    Write-Host 'localMcpUrl di config tidak valid. Bentuknya http://127.0.0.1:8080/mcp-<path>.' -ForegroundColor Red
    exit 1
}
if ($localUri.Host -notin @('127.0.0.1', 'localhost')) {
    Write-Host 'localMcpUrl harus menunjuk 127.0.0.1/localhost (supergateway lokal saja).' -ForegroundColor Red
    exit 1
}
$GatewayPort = $localUri.Port
$LocalPath = $localUri.AbsolutePath
if ($LocalPath -notmatch '^/[A-Za-z0-9._~/-]+$' -or $LocalPath -eq '/') {
    Write-Host 'Path di localMcpUrl tidak aman/kosong. Pakai bentuk /mcp-<path>.' -ForegroundColor Red
    exit 1
}
Write-Host '    Config ada. Relay dan token tidak ditampilkan.'

# --- Prasyarat: Node.js 20+ (supergateway + relay client) ---
Write-Step 'Cek Node.js'
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
    throw 'Node.js tidak ditemukan. Install Node.js 20+ dari https://nodejs.org lalu jalankan lagi.'
}
$nodeVersion = (& node.exe --version).Trim()
Write-Host "    Node.js $nodeVersion"
if ([int]($nodeVersion -replace '^v(\d+)\..*', '$1') -lt 20) {
    throw "Node.js $nodeVersion terlalu lama. Butuh Node.js 20+."
}
if (-not (Test-Path (Join-Path $Root 'node_modules\ws'))) {
    throw 'Dependency client belum terinstall. Jalankan npm install sekali di folder ini, lalu Start lagi.'
}

# --- Cari FigCraft (param/env/config, lalu lokasi umum) ---
Write-Step 'Cari instalasi FigCraft'
$preferredDir = $FigCraftDir
if (-not $preferredDir -and $config.PSObject.Properties.Name -contains 'figCraftDir') {
    $preferredDir = [string]$config.figCraftDir
}
$figDir = Find-FigCraft $preferredDir
if (-not $figDir) {
    if ($preferredDir) {
        Write-Warn2 "Folder dari parameter/env/config tidak valid atau tidak aman: $preferredDir"
    }
    Write-Warn2 'FigCraft tidak ketemu di lokasi standar.'
    $manual = (Read-Host '    Tempel path folder FigCraft (berisi figcraft.exe)').Trim().Trim('"')
    if ($manual -match '["%&^<>|`$\r\n]') {
        throw 'Path mengandung karakter yang tidak diizinkan (" % & ^ < > | ` $). Pindahkan/rename folder FigCraft, atau periksa lagi path-nya.'
    }
    if (Test-SafeFigCraftDir $manual) {
        $figDir = $manual
    } else {
        throw "Di folder itu tidak ada figcraft.exe + figcraft-cli.exe: $manual"
    }
}
$figApp = Join-Path $figDir 'figcraft.exe'
$figCli = Join-Path $figDir 'figcraft-cli.exe'
Write-Host "    $figDir"

$record = [ordered]@{
    startedAt       = (Get-Date).ToString('o')
    allowedDocument = $null
    figcraftPid     = $null
    gateway         = $null
    client          = $null
}

try {
    # --- 1. FigCraft dengan control channel ---
    Write-Step "1/3 Nyalakan FigCraft (--control $ControlPort)"
    $controlOwner = Get-PortOwner $ControlPort
    if ($controlOwner) {
        if ($controlOwner.ProcessName -notmatch '^figcraft') {
            throw "Port $ControlPort sudah dipakai proses '$($controlOwner.ProcessName)' (PID $($controlOwner.Id)), bukan FigCraft. Matikan proses itu dulu, lalu Start lagi."
        }
        Write-Host '    FigCraft sudah jalan. Lanjut.'
    } else {
        Start-Process -FilePath $figApp -ArgumentList '--control', "$ControlPort" | Out-Null
        $deadline = (Get-Date).AddSeconds(60)
        while (-not (Test-PortListening $ControlPort)) {
            if ((Get-Date) -gt $deadline) {
                throw "FigCraft tidak membuka port $ControlPort dalam 60 detik. Buka FigCraft manual, simpan kerjaanmu, tutup, lalu Start lagi."
            }
            Start-Sleep -Milliseconds 500
        }
        Write-Host '    FigCraft jalan.'
    }
    # FigCraft berencana menghapus "mcp --attach". Lebih baik berhenti
    # dengan pesan jelas daripada Gemini gagal tanpa sebab.
    if (((& $figCli mcp --help) -join "`n") -notmatch '--attach') {
        throw 'Versi FigCraft ini sudah tidak punya "figcraft-cli mcp --attach" yang dipakai bridge ini. Perbarui bridge-nya, atau pakai FigCraft 0.21.'
    }

    # --- Pagar satu dokumen: wajib pilih sebelum Gemini tersambung ---
    # Env ini diwarisi list-documents.mjs, supergateway, dan guard.
    $env:FIGCRAFT_CLI_PATH = $figCli
    $env:FIGCRAFT_CONTROL_PORT = "$ControlPort"
    Write-Step 'Pilih SATU dokumen yang boleh diedit Gemini'
    $document = Select-Document $AllowedDocument
    Write-Host "    Dokumen izin: $($document.name)"
    $record.allowedDocument = [string]$document.id
    # Id hanya berlaku selama FigCraft ini terbuka; guard mengecek PID-nya.
    $record.figcraftPid = (Get-PortOwner $ControlPort).Id
    $env:FIGCRAFT_ALLOWED_DOCUMENT = $record.allowedDocument
    $env:FIGCRAFT_ALLOWED_NAME = $document.name
    $env:FIGCRAFT_PID = "$($record.figcraftPid)"

    # --- Idempotent: sesi yang masih sehat tidak digandakan ---
    New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
    if (Test-Path $PidFile) {
        $old = $null
        try { $old = Get-Content $PidFile -Raw | ConvertFrom-Json } catch { }
        if ($old -and (Test-RecordedProcessAlive $old.gateway) -and
            (Test-RecordedProcessAlive $old.client) -and
            (Test-PortListening $GatewayPort) -and
            ([string]$old.allowedDocument -eq $record.allowedDocument) -and
            ([string]$old.figcraftPid -eq [string]$record.figcraftPid)) {
            Write-Host ''
            Write-Host 'Sesi relay sudah jalan, tidak dinyalakan ulang.' -ForegroundColor Green
            Write-Host "Dokumen izin sesi ini: $($document.name)"
            Write-Host 'Pakai connector Gemini yang sama. Selesai? Klik Stop-FigCraft-Relay.bat.'
            Write-Warn2 'Ingat: file dummy saja.'
            exit 0
        }
        # Sisa sesi lama yang sudah tidak sehat: matikan hanya proses yang
        # tercatat dan terverifikasi, lalu mulai bersih dari awal.
        if ($old) {
            Stop-VerifiedTree $old.client 'Relay client'
            Stop-VerifiedTree $old.gateway 'Supergateway'
            Start-Sleep -Milliseconds 500
        }
        Remove-RuntimeFiles
    }

    # Port supergateway tidak boleh dipakai proses asing.
    $gatewayOwner = Get-PortOwner $GatewayPort
    if ($gatewayOwner) {
        throw "Port $GatewayPort sudah dipakai proses '$($gatewayOwner.ProcessName)' (PID $($gatewayOwner.Id)), bukan sesi relay tercatat. Matikan proses itu dulu, lalu Start lagi. Script ini tidak membunuh proses asing."
    }

    # --- 2. Supergateway: stdio MCP -> Streamable HTTP lokal ---
    Write-Step "2/3 Nyalakan supergateway $SupergatewayVersion (127.0.0.1:$GatewayPort)"
    $gatewayErr = Join-Path $RuntimeDir 'supergateway.err.log'
    # Stdio supergateway = guard pagar, bukan figcraft-cli langsung.
    # Path-nya relatif terhadap folder kerja, supaya folder user yang
    # mengandung spasi tidak perlu dikutip: kutip terlepas saat melewati
    # npx.cmd -> node -> shell supergateway (terbukti gagal 2026-12-23).
    if (-not (Test-Path (Join-Path $Root 'client\mcp-guard.mjs'))) {
        throw 'client\mcp-guard.mjs tidak ada. Ekstrak ulang zip terbaru menimpa folder ini.'
    }
    $gatewayLine = "npx.cmd -y supergateway@$SupergatewayVersion --stdio `"node client/mcp-guard.mjs`"" +
        " --outputTransport streamableHttp --streamableHttpPath $LocalPath" +
        " --stateful --sessionTimeout $SessionTimeoutMs" +
        " --host 127.0.0.1 --port $GatewayPort"
    $gatewayCmd = Join-Path $RuntimeDir 'run-supergateway.cmd'
    @(
        '@echo off'
        "$gatewayLine > .runtime\supergateway.log 2> .runtime\supergateway.err.log"
    ) | Set-Content -Path $gatewayCmd -Encoding ASCII
    $gateway = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "`"$gatewayCmd`"" `
        -WorkingDirectory $Root -WindowStyle Hidden -PassThru
    $record.gateway = Get-ProcessIdentity $gateway.Id
    Save-ProcessRecord $record

    $deadline = (Get-Date).AddSeconds(120)
    while (-not (Test-PortListening $GatewayPort)) {
        if ($gateway.HasExited) {
            Show-RedactedLog $gatewayErr $LocalPath
            throw 'Supergateway berhenti sebelum siap. Log di atas sudah disensor.'
        }
        if ((Get-Date) -gt $deadline) {
            Show-RedactedLog $gatewayErr $LocalPath
            throw "Supergateway tidak membuka port $GatewayPort dalam 120 detik (unduhan npx pertama bisa lama). Stop, lalu Start lagi."
        }
        Start-Sleep -Milliseconds 500
    }
    Write-Host '    Supergateway siap (hanya 127.0.0.1, tidak terbuka ke jaringan lokal).'

    # --- 3. Relay client: WebSocket keluar ke relay Cloudflare ---
    Write-Step '3/3 Nyalakan relay client'
    $clientLog = Join-Path $RuntimeDir 'relay-client.log'
    $clientErr = Join-Path $RuntimeDir 'relay-client.err.log'
    $client = Start-Process -FilePath 'node.exe' `
        -ArgumentList 'client\relay-client.mjs' `
        -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $clientLog -RedirectStandardError $clientErr
    $record.client = Get-ProcessIdentity $client.Id
    Save-ProcessRecord $record

    $deadline = (Get-Date).AddSeconds(60)
    $connected = $false
    while (-not $connected) {
        if ($client.HasExited) {
            Show-RedactedLog $clientErr $LocalPath
            Show-RedactedLog $clientLog $LocalPath
            throw 'Relay client berhenti sebelum tersambung. Cek config dan koneksi internet, lalu Start lagi.'
        }
        if ((Get-Date) -gt $deadline) {
            Show-RedactedLog $clientLog $LocalPath
            throw 'Relay client tidak tersambung dalam 60 detik. Cek koneksi internet dan alamat relay di config, lalu Start lagi.'
        }
        $text = Get-Content $clientLog -Raw -ErrorAction SilentlyContinue
        if ($text -match 'Relay tersambung') {
            $connected = $true
        } else {
            Start-Sleep -Milliseconds 500
        }
    }
    Write-Host '    Relay tersambung.'
}
catch {
    # Gagal di tengah: jangan tinggalkan sesi setengah jalan. Kalau gateway
    # belum sempat dinyalakan, file runtime (jika ada) milik sesi lain yang
    # masih jalan: jangan dihapus, Stop membutuhkannya.
    Write-Host ''
    Write-Host "Start gagal: $($_.Exception.Message)" -ForegroundColor Red
    if ($record.gateway) {
        Stop-VerifiedTree $record.client 'Relay client'
        Stop-VerifiedTree $record.gateway 'Supergateway'
        Start-Sleep -Milliseconds 500
        Remove-RuntimeFiles
        Write-Host 'Proses sesi ini dimatikan, FigCraft dibiarkan terbuka.'
    }
    exit 1
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host ' SIAP. Gemini bisa memakai connector FigCraft yang sama.' -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Green
Write-Host "Pagar aktif. Dokumen yang boleh disentuh Gemini: $($document.name)" -ForegroundColor Green
Write-Host 'Chat baru di Gemini, ketik @, pilih connector FigCraft relay.'
Write-Host 'Alamat tetap, tidak perlu connect ulang, tidak perlu URL baru.'
Write-Host 'Biarkan dokumen itu dan FigCraft terbuka. Kalau ditutup, Stop lalu Start lagi.'
Write-Warn2 'File dummy saja sampai tes batas akses A/B lolos di mesin ini.'
Write-Host 'Selesai? Klik Stop-FigCraft-Relay.bat. FigCraft tetap terbuka.'
