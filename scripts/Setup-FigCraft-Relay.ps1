<#
.SYNOPSIS
  Setup sekali klik figcraft-gemini-bridge relay.

  Satu jalan: cek Node + npm install, login Cloudflare, minta
  ADMIN_PASSWORD sekali (tersembunyi), generate CLIENT_TOKEN dan
  SESSION_SECRET acak di memori, upload ketiganya sebagai secret
  Worker, deploy, verifikasi ke relay-nya langsung, lalu tulis config
  client lokal.

  Secret tidak pernah ditampilkan, tidak ditulis ke file/chat/log.
  CLIENT_TOKEN hanya hidup di secret Cloudflare + config lokal.
  ADMIN_PASSWORD hanya di kepala/password manager user + secret
  Cloudflare. Pemakaian berikutnya cukup Start/Stop satu klik.

  Setup ulang = ganti kunci. Config yang sudah ada tidak ditimpa tanpa
  konfirmasi, dan alamat relay tetap sama, tapi semua akses lama mati:
  token client lama dan sesi Gemini yang sudah connect. Gemini cukup
  approve ulang sekali dengan password baru.

.PARAMETER AdminPassword
  Lewati pertanyaan password (untuk otomatisasi/tes). Kosongkan untuk
  pemakaian biasa.
#>
[CmdletBinding()]
param([securestring]$AdminPassword)

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$ConfigFile = Join-Path $Root 'client\relay-client.config.json'
$LocalMcpUrl = 'http://127.0.0.1:8080/mcp-relay-local'

$script:Step = 'mulai'
$script:UploadedSecrets = @()

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Warn2([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }

function New-RandomSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($bytes)
}

# Jalankan wrangler dengan stdin persis $StdinValue (tanpa newline
# tambahan, tanpa file sementara berisi secret). Output ditangkap;
# secret tidak pernah masuk output.
function Invoke-Wrangler([string[]]$Arguments, [string]$StdinValue = '') {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'cmd.exe'
    $psi.Arguments = '/c npx.cmd wrangler ' + ($Arguments -join ' ')
    $psi.WorkingDirectory = $Root
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $proc = [System.Diagnostics.Process]::Start($psi)
    $outTask = $proc.StandardOutput.ReadToEndAsync()
    $errTask = $proc.StandardError.ReadToEndAsync()
    if ($StdinValue) { $proc.StandardInput.Write($StdinValue) }
    $proc.StandardInput.Close()
    $proc.WaitForExit()
    return [pscustomobject]@{
        ExitCode = $proc.ExitCode
        Output   = $outTask.Result + $errTask.Result
    }
}

# Windows PowerShell menulis stdin program lain dengan encoding konsol.
# Sesudah "chcp 65001" (di .bat) itu UTF-8 dengan BOM: tiga byte ekstra
# ikut masuk ke depan setiap secret, dan token/password tidak pernah
# cocok. Encoding dibaca saat proses dimulai, jadi diatur di sini.
function Set-StdinWithoutBom {
    try { [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
    if ([Console]::InputEncoding.GetPreamble().Length -gt 0) {
        throw 'Encoding konsol tidak bisa diatur, secret bisa rusak saat dikirim. Jalankan Setup lewat Setup-FigCraft-Relay.bat.'
    }
}

function Send-Secret([string]$Name, [string]$Value) {
    if (-not $Value) { throw "Nilai secret $Name kosong sebelum upload. Setup berhenti, tidak ada secret kosong yang dikirim." }
    $result = Invoke-Wrangler @('secret', 'put', $Name) $Value
    if ($result.ExitCode -ne 0 -or $result.Output -notmatch 'Success') {
        throw "Upload secret $Name gagal. Output wrangler: $($result.Output.Trim())"
    }
    $script:UploadedSecrets += $Name
    Write-Host "    Secret $Name terupload."
}

# Status HTTP saja, termasuk 4xx/5xx. 0 = tidak tersambung.
function Get-HttpStatus([hashtable]$Request) {
    try {
        return [int](Invoke-WebRequest @Request -UseBasicParsing -TimeoutSec 15).StatusCode
    } catch {
        if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
        return 0
    }
}

# Ulangi sampai status yang diharapkan muncul. Mengembalikan status terakhir.
function Wait-HttpStatus([hashtable]$Request, [int]$Expected, [int]$Attempts) {
    foreach ($attempt in 1..$Attempts) {
        $status = Get-HttpStatus $Request
        if ($status -eq $Expected -or $attempt -eq $Attempts) { return $status }
        Start-Sleep -Seconds 5
    }
}

$plainPassword = $null
$clientToken = $null
$sessionSecret = $null

try {
    Write-Host '============================================================'
    Write-Host ' Setup FigCraft -> Gemini Web (relay Cloudflare)'
    Write-Host '============================================================'
    Write-Host 'Setup ini hanya sekali. Berikutnya cukup Start/Stop.'
    Write-Host 'Yang dibutuhkan: akun Cloudflare gratis + Node.js 20+.'

    # --- Config lama: jangan timpa diam-diam ---
    $script:Step = 'cek config lama'
    $oldConfig = $null
    if (Test-Path $ConfigFile) {
        try { $oldConfig = Get-Content $ConfigFile -Raw | ConvertFrom-Json } catch { }
        Write-Step 'Config client sudah ada'
        Write-Warn2 'Setup ulang mengganti password dan semua token. Alamat relay'
        Write-Warn2 'tetap sama, tapi akses lama mati: Gemini wajib approve ulang'
        Write-Warn2 'sekali dengan password baru.'
        $answer = (Read-Host '    Lanjut setup ulang? (y/n)').Trim().ToLower()
        if ($answer -ne 'y') {
            Write-Host 'Setup dibatalkan. Config lama tidak diubah.'
            exit 0
        }
    }

    # --- Node.js 20+ dan dependency ---
    $script:Step = 'cek Node.js'
    Write-Step 'Cek Node.js'
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
        throw 'Node.js tidak ditemukan. Install Node.js 20+ dari https://nodejs.org lalu jalankan Setup lagi.'
    }
    $nodeVersion = (& node.exe --version).Trim()
    Write-Host "    Node.js $nodeVersion"
    if ([int]($nodeVersion -replace '^v(\d+)\..*', '$1') -lt 20) {
        throw "Node.js $nodeVersion terlalu lama. Butuh Node.js 20+."
    }
    $needsInstall = -not (Test-Path (Join-Path $Root 'node_modules\ws')) -or
                    -not (Test-Path (Join-Path $Root 'node_modules\.bin\wrangler.cmd'))
    if ($needsInstall) {
        $script:Step = 'npm install'
        Write-Step 'Install dependency (npm install)'
        Push-Location $Root
        try {
            & npm.cmd install
            if ($LASTEXITCODE -ne 0) { throw 'npm install gagal. Cek koneksi internet, lalu jalankan Setup lagi.' }
        } finally { Pop-Location }
    } else {
        Write-Host '    Dependency sudah terinstall.'
    }

    # --- Login Cloudflare ---
    $script:Step = 'login Cloudflare'
    Write-Step 'Cek login Cloudflare'
    Push-Location $Root
    try {
        $whoami = Invoke-Wrangler @('whoami')
        if ($whoami.ExitCode -ne 0 -or $whoami.Output -match 'not authenticated|not logged in') {
            Write-Host '    Belum login. Browser akan terbuka untuk login Cloudflare.'
            Write-Host '    Selesaikan login di browser, lalu kembali ke sini.'
            & npx.cmd wrangler login
            if ($LASTEXITCODE -ne 0) { throw 'Login Cloudflare gagal/batal. Jalankan Setup lagi untuk mengulang.' }
            $whoami = Invoke-Wrangler @('whoami')
            if ($whoami.ExitCode -ne 0 -or $whoami.Output -match 'not authenticated|not logged in') {
                throw 'Sesudah login, wrangler tetap belum terautentikasi. Jalankan Setup lagi.'
            }
        }
        Write-Host '    Sudah login Cloudflare.'

        # --- Password admin: sekali, tersembunyi, tidak disimpan ---
        $script:Step = 'minta ADMIN_PASSWORD'
        Write-Step 'Buat password admin relay'
        Write-Host '    Password ini dipakai saat Gemini connect (halaman approve).'
        Write-Host '    Simpan di password manager. Tidak ditampilkan, tidak'
        Write-Host '    ditulis ke file mana pun oleh script ini.'
        $attempts = 0
        if ($AdminPassword) {
            $plainPassword = (New-Object System.Net.NetworkCredential '', $AdminPassword).Password
            if ($plainPassword.Length -lt 8) { throw 'Password admin minimal 8 karakter.' }
        }
        while (-not $plainPassword) {
            $attempts++
            if ($attempts -gt 3) { throw 'Password tidak cocok tiga kali. Jalankan Setup lagi.' }
            $secure1 = Read-Host '    Password admin baru' -AsSecureString
            $secure2 = Read-Host '    Ulangi password admin' -AsSecureString
            $bstr1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure1)
            $bstr2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure2)
            try {
                $plain1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr1)
                $plain2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr2)
            } finally {
                [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr1)
                [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr2)
            }
            if ($plain1.Length -lt 8) {
                Write-Warn2 'Terlalu pendek, minimal 8 karakter.'
            } elseif ($plain1 -ne $plain2) {
                Write-Warn2 'Tidak cocok, ulangi.'
            } else {
                $plainPassword = $plain1
            }
            $plain1 = $null; $plain2 = $null
        }

        # --- Deploy dulu: Worker tercipta, alamat tetap didapat ---
        $script:Step = 'deploy relay'
        Write-Step 'Deploy relay ke Cloudflare'
        # Tanpa redirect: pesan wrangler terlihat, dan akun Cloudflare baru
        # bisa menjawab pertanyaan nama subdomain workers.dev. Alamatnya
        # dibaca dari file laporan wrangler.
        $deployReport = [System.IO.Path]::GetTempFileName()
        $env:WRANGLER_OUTPUT_FILE_PATH = $deployReport
        try {
            & npx.cmd wrangler deploy
            if ($LASTEXITCODE -ne 0) {
                throw 'Deploy gagal. Baca pesan wrangler di atas, perbaiki, lalu jalankan Setup lagi.'
            }
            $deployText = [string](Get-Content $deployReport -Raw)
        } finally {
            Remove-Item Env:\WRANGLER_OUTPUT_FILE_PATH
            Remove-Item $deployReport -Force -ErrorAction SilentlyContinue
        }
        $relayUrl = $null
        if ($deployText -match '[A-Za-z0-9.-]+\.workers\.dev') {
            $relayUrl = 'https://' + $Matches[0]
        } elseif ($oldConfig -and [string]$oldConfig.relayUrl -match '^https://[A-Za-z0-9.-]+\.workers\.dev$') {
            $relayUrl = [string]$oldConfig.relayUrl
        } else {
            $manual = (Read-Host '    Tempel alamat relay hasil deploy (https://....workers.dev)').Trim().TrimEnd('/')
            if ($manual -match '^https://[A-Za-z0-9.-]+\.workers\.dev$') {
                $relayUrl = $manual
            } else {
                throw "Alamat relay tidak dikenali: $manual"
            }
        }
        Write-Host "    Alamat relay: $relayUrl"

        # --- Secret: generate di memori, upload lewat stdin ---
        $script:Step = 'upload secret'
        Write-Step 'Upload secret relay'
        Set-StdinWithoutBom
        $clientToken = New-RandomSecret
        $sessionSecret = New-RandomSecret
        Send-Secret 'ADMIN_PASSWORD' $plainPassword
        Send-Secret 'SESSION_SECRET' $sessionSecret
        # Terakhir: begitu token ini diterima relay, dua di atas pasti aktif.
        Send-Secret 'CLIENT_TOKEN' $clientToken

        # --- Bukti: relay menerima token dan password yang barusan dibuat ---
        # /health saja tidak cukup, tetap hijau walau isi secret rusak.
        $script:Step = 'verifikasi relay'
        Write-Step 'Verifikasi relay'
        Write-Host '    Subdomain workers.dev baru bisa butuh beberapa menit.'
        $status = Wait-HttpStatus @{ Uri = "$relayUrl/health" } 200 36
        if ($status -ne 200) {
            throw "Relay di $relayUrl belum menjawab sehat di /health (status $status). Config belum ditulis. Tunggu beberapa menit lalu jalankan Setup lagi."
        }
        # 426 = token benar, tinggal WebSocket. 401 = token ditolak.
        $status = Wait-HttpStatus @{ Uri = "$relayUrl/ws/client"; Headers = @{ Authorization = "Bearer $clientToken" } } 426 12
        if ($status -ne 426) {
            throw "Relay tidak menerima CLIENT_TOKEN yang barusan diupload (status $status). Config belum ditulis. Jalankan Setup lagi."
        }
        # Paling banyak 3 percobaan: relay mengunci sesudah 5 password salah.
        $status = Wait-HttpStatus @{
            Uri = "$relayUrl/oauth/token"; Method = 'Post'
            Body = @{ grant_type = 'client_credentials'; client_id = 'figcraft'; client_secret = $plainPassword }
        } 200 3
        if ($status -eq 429) {
            Write-Warn2 'Password belum bisa dicek: relay sedang terkunci karena terlalu'
            Write-Warn2 'banyak password salah. Tunggu 15 menit sebelum connect Gemini.'
        } elseif ($status -ne 200) {
            throw "Relay tidak menerima password admin yang barusan diupload (status $status). Config belum ditulis. Jalankan Setup lagi."
        }
        Write-Host '    Relay sehat dan menerima kunci baru.'

        # --- Config client lokal, otomatis ---
        $script:Step = 'tulis config client'
        Write-Step 'Tulis config client lokal'
        $config = [ordered]@{
            relayUrl    = $relayUrl
            clientToken = $clientToken
            localMcpUrl = $LocalMcpUrl
        }
        if ($oldConfig -and $oldConfig.PSObject.Properties.Name -contains 'figCraftDir' -and [string]$oldConfig.figCraftDir) {
            $config['figCraftDir'] = [string]$oldConfig.figCraftDir
        }
        $config | ConvertTo-Json | Out-File -Encoding ascii $ConfigFile
        Write-Host '    client\relay-client.config.json tertulis.'
        Write-Warn2 'File itu berisi token: jangan commit, jangan screenshot.'
    } finally { Pop-Location }

    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host ' SETUP SELESAI. Tinggal connect Gemini sekali.' -ForegroundColor Green
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host ''
    if ($oldConfig) {
        Write-Host 'Connector Gemini yang lama: hubungkan ulang dan approve dengan'
        Write-Host 'password baru. Kalau belum punya connector:'
    } else {
        Write-Host 'Connect Gemini (sekali saja):'
    }
    Write-Host '  1. Gemini Web -> Setelan -> Kecerdasan Personal ->'
    Write-Host '     Aplikasi Terhubung -> + Kustom'
    Write-Host "  2. URL Server MCP: $relayUrl/mcp"
    Write-Host '  3. Client ID dan Client Secret: kosongkan'
    Write-Host '  4. Berikutnya -> halaman approve -> masukkan password'
    Write-Host '     admin yang barusan dibuat -> Setujui'
    Write-Host ''
    Write-Host 'Pemakaian harian sesudah itu:'
    Write-Host '  1. Klik Start-FigCraft-Relay.bat, pilih dokumen yang'
    Write-Host '     boleh diedit Gemini, tunggu SIAP.'
    Write-Host '  2. Chat baru di Gemini, ketik @, pilih connector itu.'
    Write-Host '  3. Selesai: klik Stop-FigCraft-Relay.bat.'
    Write-Warn2 'File dummy saja sampai tes batas akses A/B lolos di mesin ini.'
}
catch {
    Write-Host ''
    Write-Host "Setup gagal di langkah: $script:Step" -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    if ($script:UploadedSecrets.Count -gt 0) {
        Write-Host "Secret yang sudah terupload: $($script:UploadedSecrets -join ', ')."
        Write-Host 'Tidak ada secret kosong yang dikirim script ini.'
    } else {
        Write-Host 'Belum ada secret yang terupload.'
    }
    Write-Host 'Perbaiki penyebabnya, lalu jalankan Setup lagi dari awal.'
    Write-Host 'Setup ulang aman: config lama tidak ditimpa tanpa konfirmasi.'
    exit 1
}
finally {
    $plainPassword = $null
    $clientToken = $null
    $sessionSecret = $null
}
