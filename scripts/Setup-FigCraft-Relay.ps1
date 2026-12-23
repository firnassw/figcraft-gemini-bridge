<#
.SYNOPSIS
  Setup sekali klik figcraft-gemini-bridge relay.

  Satu jalan: cek Node + npm install, login Cloudflare, minta
  ADMIN_PASSWORD sekali (tersembunyi), generate CLIENT_TOKEN dan
  SESSION_SECRET acak di memori, upload ketiganya sebagai secret
  Worker, deploy, verifikasi /health, lalu tulis config client lokal.

  Secret tidak pernah ditampilkan, tidak ditulis ke file/chat/log.
  CLIENT_TOKEN hanya hidup di secret Cloudflare + config lokal.
  ADMIN_PASSWORD hanya di kepala/password manager user + secret
  Cloudflare. Pemakaian berikutnya cukup Start/Stop satu klik.

  Setup ulang aman: config yang sudah ada tidak ditimpa tanpa
  konfirmasi. Alamat relay sama, jadi connector Gemini lama tetap
  menunjuk tempat yang benar; config baru wajib dipakai client
  lokal (token lama mati). SESSION_SECRET yang sudah ada tidak
  diganti supaya sesi OAuth Gemini tidak putus, kecuali terbukti
  kosong lewat /health.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$ConfigFile = Join-Path $Root 'client\relay-client.config.json'
$LocalMcpUrl = 'http://127.0.0.1:8080/mcp-relay-local'
$SecretNames = @('ADMIN_PASSWORD', 'CLIENT_TOKEN', 'SESSION_SECRET')

$script:Step = 'mulai'
$script:UploadedSecrets = @()
$script:SkippedSessionSecret = $false

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }
function Write-Warn2([string]$Text) { Write-Host "    $Text" -ForegroundColor Yellow }

function New-RandomSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($bytes)
}

# Jalankan perintah wrangler dengan stdin persis $StdinValue (tanpa
# newline tambahan, tanpa file sementara berisi secret). Output
# ditangkap; secret tidak pernah masuk output.
function Invoke-WranglerWithStdin([string[]]$Arguments, [string]$StdinValue) {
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
    $proc.StandardInput.Write($StdinValue)
    $proc.StandardInput.Close()
    $proc.WaitForExit()
    return [pscustomobject]@{
        ExitCode = $proc.ExitCode
        Output   = $outTask.Result + $errTask.Result
    }
}

function Invoke-WranglerCapture([string[]]$Arguments) {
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
    $proc.StandardInput.Close()
    $proc.WaitForExit()
    return [pscustomobject]@{
        ExitCode = $proc.ExitCode
        Output   = $outTask.Result + $errTask.Result
    }
}

function Get-SecretNames {
    $result = Invoke-WranglerCapture @('secret', 'list')
    if ($result.ExitCode -ne 0) { return @() }
    $names = @()
    foreach ($name in $SecretNames) {
        if ($result.Output -match [regex]::Escape($name)) { $names += $name }
    }
    return $names
}

function Send-Secret([string]$Name, [string]$Value) {
    if (-not $Value) { throw "Nilai secret $Name kosong sebelum upload. Setup berhenti, tidak ada secret kosong yang dikirim." }
    $result = Invoke-WranglerWithStdin @('secret', 'put', $Name) $Value
    if ($result.ExitCode -ne 0 -or $result.Output -notmatch 'Success') {
        throw "Upload secret $Name gagal. Output wrangler: $($result.Output.Trim())"
    }
    $script:UploadedSecrets += $Name
    Write-Host "    Secret $Name terupload."
}

function Test-RelayHealth([string]$RelayUrl) {
    foreach ($attempt in 1..6) {
        try {
            $health = Invoke-RestMethod -Uri "$RelayUrl/health" -TimeoutSec 15
            if ($health.ok -eq $true) { return $true }
        } catch { }
        if ($attempt -lt 6) { Start-Sleep -Seconds 5 }
    }
    return $false
}

$adminPassword = $null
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
        Write-Warn2 'Setup ulang akan mengganti CLIENT_TOKEN dan ADMIN_PASSWORD.'
        Write-Warn2 'Alamat relay tetap sama, connector Gemini lama tetap menunjuk'
        Write-Warn2 'tempat yang benar, tapi client lokal wajib pakai config baru'
        Write-Warn2 '(token lama mati). Gemini mungkin minta approve ulang.'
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
        $whoami = Invoke-WranglerCapture @('whoami')
        if ($whoami.ExitCode -ne 0 -or $whoami.Output -match 'not authenticated|not logged in') {
            Write-Host '    Belum login. Browser akan terbuka untuk login Cloudflare.'
            Write-Host '    Selesaikan login di browser, lalu kembali ke sini.'
            & npx.cmd wrangler login
            if ($LASTEXITCODE -ne 0) { throw 'Login Cloudflare gagal/batal. Jalankan Setup lagi untuk mengulang.' }
            $whoami = Invoke-WranglerCapture @('whoami')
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
        while (-not $adminPassword) {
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
                $adminPassword = $plain1
            }
            $plain1 = $null; $plain2 = $null
        }

        # --- Deploy dulu: Worker tercipta, alamat tetap didapat ---
        $script:Step = 'deploy relay'
        Write-Step 'Deploy relay ke Cloudflare'
        $deployOut = & npx.cmd wrangler deploy 2>&1 | Tee-Object -Variable deployLines
        if ($LASTEXITCODE -ne 0) {
            throw 'Deploy gagal. Baca pesan wrangler di atas, perbaiki, lalu jalankan Setup lagi.'
        }
        $deployText = ($deployLines | Out-String)
        $relayUrl = $null
        if ($deployText -match 'https://[A-Za-z0-9.-]+\.workers\.dev') {
            $relayUrl = $Matches[0]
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
        $existingSecrets = Get-SecretNames
        $clientToken = New-RandomSecret
        Send-Secret 'ADMIN_PASSWORD' $adminPassword
        Send-Secret 'CLIENT_TOKEN' $clientToken
        if ($existingSecrets -contains 'SESSION_SECRET') {
            # Jangan ganti: sesi OAuth Gemini yang sudah connect tetap
            # hidup. Kalau ternyata kosong, /health di bawah gagal dan
            # secret ini digenerate ulang di sana.
            $script:SkippedSessionSecret = $true
            Write-Host '    SESSION_SECRET sudah ada, dipertahankan.'
        } else {
            $sessionSecret = New-RandomSecret
            Send-Secret 'SESSION_SECRET' $sessionSecret
        }

        # Verifikasi nama secret ada, tanpa menampilkan nilai.
        $script:Step = 'verifikasi secret'
        $namesNow = Get-SecretNames
        $missing = $SecretNames | Where-Object { $namesNow -notcontains $_ }
        if ($missing) {
            throw "Secret belum lengkap di Cloudflare: $($missing -join ', ') tidak muncul di secret list. Jalankan Setup lagi."
        }
        Write-Host '    Ketiga secret ada di Cloudflare.'

        # --- Health: bukti secret tidak kosong ---
        $script:Step = 'verifikasi /health'
        Write-Step 'Verifikasi relay hidup'
        if (-not (Test-RelayHealth $relayUrl)) {
            if ($script:SkippedSessionSecret) {
                Write-Warn2 'Relay belum sehat, SESSION_SECRET lama mungkin kosong. Digenerate ulang.'
                $sessionSecret = New-RandomSecret
                Send-Secret 'SESSION_SECRET' $sessionSecret
                $script:SkippedSessionSecret = $false
            }
            if (-not (Test-RelayHealth $relayUrl)) {
                throw "Relay di $relayUrl belum menjawab sehat di /health. Secret sudah terupload, config belum ditulis. Tunggu sebentar lalu jalankan Setup lagi."
            }
        }
        Write-Host '    Relay sehat.'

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
    Write-Host 'Connect Gemini (sekali saja):'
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
    $adminPassword = $null
    $clientToken = $null
    $sessionSecret = $null
}
