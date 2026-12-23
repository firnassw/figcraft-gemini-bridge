<#
.SYNOPSIS
  Mematikan sesi relay yang dinyalakan Start-FigCraft-Relay.ps1:
  relay client + supergateway. Aplikasi FigCraft tidak ditutup.

  Setelah Stop, Gemini tidak bisa edit lagi (relay menjawab 503).
  Sesi berikutnya cukup Start lagi; connector Gemini tidak diubah.

  Keamanan: PID dari .runtime\processes.json diverifikasi dulu (nama
  proses + waktu mulai harus cocok dengan catatan) sebelum dimatikan,
  supaya PID yang sudah dipakai ulang proses lain tidak ikut terbunuh.
  File runtime (log + wrapper .cmd berisi path) dihapus setelahnya.
  Stop saat sesi sudah mati tidak error.
#>
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $Root '.runtime'
$PidFile = Join-Path $RuntimeDir 'processes.json'
$RuntimeFiles = @(
    'processes.json', 'supergateway.log', 'supergateway.err.log',
    'relay-client.log', 'relay-client.err.log',
    'run-supergateway.cmd', 'figcraft-mcp.cmd'
)

function Remove-RuntimeFiles {
    foreach ($name in $RuntimeFiles) {
        Remove-Item (Join-Path $RuntimeDir $name) -Force -ErrorAction SilentlyContinue
    }
}

# $Entry: objek { pid, name, startedAt } dari processes.json.
# $ExpectedNames: nama proses yang masuk akal untuk peran ini (catatan lama).
function Stop-VerifiedTree($Entry, [string]$Label, [string[]]$ExpectedNames) {
    if (-not $Entry -or -not $Entry.pid) {
        Write-Host "  $Label tidak tercatat, dilewati."
        return
    }
    $processId = [int]$Entry.pid
    $proc = Get-Process -Id $processId -ErrorAction SilentlyContinue
    if (-not $proc) {
        Write-Host "  $Label (PID $processId) sudah tidak jalan."
        return
    }

    $verified = $false
    if ($Entry.name -and $Entry.startedAt) {
        $recordedStart = [datetime]::Parse($Entry.startedAt)
        $driftSeconds = [math]::Abs(($proc.StartTime - $recordedStart).TotalSeconds)
        $verified = ($proc.ProcessName -eq $Entry.name) -and ($driftSeconds -le 5)
        if (-not $verified) {
            Write-Host "  $Label (PID $processId) TIDAK dimatikan: proses sekarang '$($proc.ProcessName)' mulai $($proc.StartTime.ToString('s')), tidak cocok dengan catatan '$($Entry.name)' $($Entry.startedAt). Kemungkinan PID sudah dipakai ulang." -ForegroundColor Yellow
            return
        }
    } else {
        # Catatan format lama (hanya PID): minimal nama proses harus masuk akal.
        $verified = $ExpectedNames -contains $proc.ProcessName
        if (-not $verified) {
            Write-Host "  $Label (PID $processId) TIDAK dimatikan: nama proses '$($proc.ProcessName)' tidak sesuai harapan ($($ExpectedNames -join '/'))." -ForegroundColor Yellow
            return
        }
        Write-Host "  Catatan lama tanpa identitas proses; nama '$($proc.ProcessName)' cocok, dilanjutkan." -ForegroundColor Yellow
    }

    & taskkill.exe /PID $processId /T /F 2>$null | Out-Null
    Write-Host "  $Label (PID $processId, $($proc.ProcessName)) dimatikan."
}

if (-not (Test-Path $PidFile)) {
    Write-Host 'Tidak ada sesi relay aktif. Kemungkinan memang sudah mati.'
    Remove-RuntimeFiles
    Write-Host 'FigCraft dibiarkan terbuka.'
    exit 0
}

$p = $null
try {
    $p = Get-Content $PidFile -Raw | ConvertFrom-Json
} catch {
    Write-Host 'Catatan proses rusak, tidak ada proses yang dimatikan.' -ForegroundColor Yellow
    Remove-RuntimeFiles
    Write-Host 'FigCraft dibiarkan terbuka.'
    exit 0
}

Write-Host 'Mematikan sesi FigCraft -> Gemini (relay)...'
# Client dulu: WebSocket tutup, Gemini langsung menerima 503.
Stop-VerifiedTree $p.client 'Relay client' @('node')
Stop-VerifiedTree $p.gateway 'Supergateway' @('cmd', 'node')

Start-Sleep -Milliseconds 500
Remove-RuntimeFiles
Write-Host 'Selesai. Gemini tidak bisa edit lagi sampai Start berikutnya.'
Write-Host 'FigCraft dibiarkan terbuka.'
