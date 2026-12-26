param(
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$DataDir = Join-Path $RootDir "data"
$PmDataPath = Join-Path $DataDir "pm-data.json"
$SentStatePath = Join-Path $DataDir "wa-sent-state.json"

$Provider = ($env:WA_PROVIDER | Out-String).Trim().ToLower()
$ApiToken = ($env:WA_API_TOKEN | Out-String).Trim()
$WebhookUrl = ($env:WA_WEBHOOK_URL | Out-String).Trim()
$ExtraKey = ($env:WA_EXTRA_KEY | Out-String).Trim()
$RemDays = 3
if ($env:WA_REMINDER_DAYS) {
  $parsedRem = 0
  if ([int]::TryParse($env:WA_REMINDER_DAYS, [ref]$parsedRem) -and $parsedRem -ge 0) {
    $RemDays = $parsedRem
  }
}

function Normalize-Phone([string]$num) {
  if ([string]::IsNullOrWhiteSpace($num)) { return "" }
  $digits = ($num -replace '[^\d]', '')
  if (-not $digits) { return "" }
  if ($digits.StartsWith("0")) { $digits = "62" + $digits.Substring(1) }
  return $digits
}

function Parse-PhoneList([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return @() }
  $parts = $raw -split '[,;\r\n]+'
  $seen = New-Object System.Collections.Generic.List[string]
  $out = @()
  foreach ($p in $parts) {
    $trimmed = $p.Trim()
    if (-not $trimmed) { continue }
    $pair = $trimmed -split ':', 2
    $norm = Normalize-Phone $pair[0]
    $key = if ($pair.Count -gt 1) { $pair[1].Trim() } else { "" }
    if ($norm.Length -ge 8 -and -not $seen.Contains($norm)) {
      $seen.Add($norm)
      $out += [PSCustomObject]@{ phone = $norm; apiKey = $key }
    }
  }
  return ,$out
}

function Get-SentState {
  if (-not (Test-Path $SentStatePath)) { return @() }
  try {
    $raw = [System.IO.File]::ReadAllText($SentStatePath, [System.Text.UTF8Encoding]::new($false))
    if ([string]::IsNullOrWhiteSpace($raw)) { return @() }
    $parsed = $raw | ConvertFrom-Json
    if ($parsed -is [System.Array]) { return @($parsed) }
    if ($null -eq $parsed) { return @() }
    return @($parsed)
  } catch {
    return @()
  }
}

function Save-SentState([string[]]$keys) {
  $trimmed = @($keys | Select-Object -Last 500)
  $json = ConvertTo-Json -InputObject $trimmed -Depth 3
  if ($trimmed.Count -eq 0) { $json = "[]" }
  elseif ($trimmed.Count -eq 1 -and -not $json.TrimStart().StartsWith("[")) { $json = "[$json]" }
  [System.IO.File]::WriteAllText($SentStatePath, $json, [System.Text.UTF8Encoding]::new($false))
}

function Send-GatewayMessage([string]$target, [string]$message, [string]$unit, [string]$dedupKey, [string]$perNumberKey = "") {
  if ($DryRun) {
    $keyInfo = if ($perNumberKey) { " key=set" } else { "" }
    Write-Output "[DRY-RUN] Would send via '$Provider' to $target$keyInfo ($dedupKey)"
    return $true
  }
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
  } catch {}

  try {
    if ($Provider -eq "fonnte") {
      if (-not $ApiToken) { throw "WA_API_TOKEN (Fonnte) belum diisi" }
      $resp = Invoke-RestMethod -Uri "https://api.fonnte.com/send" -Method Post -Headers @{ Authorization = $ApiToken } -Body @{ target = $target; message = $message } -TimeoutSec 25
      if ($resp.status -eq $true) { return $true }
      Write-Warning "Fonnte gagal ke $target : $($resp | ConvertTo-Json -Compress)"
      return $false
    }
    elseif ($Provider -eq "wablas") {
      if (-not $ApiToken -or -not $WebhookUrl) { throw "WA_WEBHOOK_URL atau WA_API_TOKEN (Wablas) belum diisi" }
      Invoke-RestMethod -Uri $WebhookUrl -Method Post -Headers @{ Authorization = $ApiToken } -Body @{ phone = $target; message = $message } -TimeoutSec 25 | Out-Null
      return $true
    }
    elseif ($Provider -eq "callmebot") {
      $cmbKey = if ($perNumberKey) { $perNumberKey } else { $ExtraKey }
      if (-not $cmbKey) { throw "CallMeBot API Key belum diisi (pakai format nomor:apikey di WA_SNT_NUMBERS/WA_SNL_NUMBERS atau WA_EXTRA_KEY)" }
      $enc = [System.Uri]::EscapeDataString($message)
      $iwrParams = @{
        Uri        = "https://api.callmebot.com/whatsapp.php?phone=$target&text=$enc&apikey=$cmbKey"
        TimeoutSec = 25
      }
      if ($PSVersionTable.PSVersion.Major -lt 6) { $iwrParams["UseBasicParsing"] = $true }
      Invoke-WebRequest @iwrParams | Out-Null
      return $true
    }
    elseif ($Provider -eq "meta") {
      if (-not $ApiToken -or -not $ExtraKey) { throw "WA_API_TOKEN atau WA_EXTRA_KEY (Meta Phone ID) belum diisi" }
      $bodyJson = @{
        messaging_product = "whatsapp"
        to                = $target
        type              = "text"
        text              = @{ body = $message }
      } | ConvertTo-Json -Depth 4
      Invoke-RestMethod -Uri "https://graph.facebook.com/v19.0/$ExtraKey/messages" -Method Post -Headers @{ Authorization = "Bearer $ApiToken"; "Content-Type" = "application/json" } -Body $bodyJson -TimeoutSec 25 | Out-Null
      return $true
    }
    elseif ($Provider -eq "webhook") {
      if (-not $WebhookUrl) { throw "WA_WEBHOOK_URL belum diisi" }
      $headers = @{ "Content-Type" = "application/json" }
      if ($ApiToken) { $headers["Authorization"] = "Bearer $ApiToken" }
      $bodyJson = @{
        target   = $target
        message  = $message
        unit     = $unit
        dedupKey = $dedupKey
        sentAt   = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
      } | ConvertTo-Json -Depth 4
      Invoke-RestMethod -Uri $WebhookUrl -Method Post -Headers $headers -Body $bodyJson -TimeoutSec 25 | Out-Null
      return $true
    }
    else {
      Write-Warning "WA_PROVIDER '$Provider' tidak dikenali. Gunakan: fonnte, wablas, callmebot, meta, atau webhook."
      return $false
    }
  } catch {
    Write-Warning "Gagal kirim WA ke $target : $($_.Exception.Message)"
    return $false
  }
}

if (-not (Test-Path $PmDataPath)) {
  Write-Output "pm-data.json tidak ditemukan, lewati notifikasi WA."
  exit 0
}

$sntNumbers = Parse-PhoneList $env:WA_SNT_NUMBERS
$snlNumbers = Parse-PhoneList $env:WA_SNL_NUMBERS

if (-not $Provider -and -not $DryRun) {
  Write-Output "WA_PROVIDER belum dikonfigurasi di GitHub Secrets. Notifikasi WA otomatis dilewati."
  exit 0
}

if ($sntNumbers.Count -eq 0 -and $snlNumbers.Count -eq 0 -and -not $DryRun) {
  Write-Output "WA_SNT_NUMBERS dan WA_SNL_NUMBERS belum diisi di GitHub Secrets. Dilewati."
  exit 0
}

$pm = [System.IO.File]::ReadAllText($PmDataPath, [System.Text.UTF8Encoding]::new($false)) | ConvertFrom-Json
$sentKeys = New-Object System.Collections.Generic.List[string]
foreach ($k in (Get-SentState)) { if ($k) { $sentKeys.Add([string]$k) } }

$todayStr = (Get-Date).ToString("yyyy-MM-dd")
$todayDt = [datetime]::ParseExact($todayStr, "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture)
$totalSent = 0

function Broadcast-ToUnit([string]$unitName, $recipients, [string]$message, [string]$baseKey) {
  $okCount = 0
  foreach ($r in $recipients) {
    $num = $r.phone
    $perNumKey = "$baseKey|$num"
    if ($sentKeys.Contains($perNumKey)) { continue }
    $ok = Send-GatewayMessage $num $message $unitName $perNumKey $r.apiKey
    if ($ok) {
      $sentKeys.Add($perNumKey)
      $okCount++
    }
  }
  return $okCount
}

foreach ($unitName in @("SNT", "SNL")) {
  $numbers = if ($unitName -eq "SNT") { $sntNumbers } else { $snlNumbers }
  if ($numbers.Count -eq 0) {
    if ($DryRun) { Write-Output "[DRY-RUN] No numbers configured for $unitName" }
    continue
  }

  $arr = if ($unitName -eq "SNT") { @($pm.snt) } else { @($pm.snl) }
  $dueList = New-Object System.Collections.Generic.List[object]

  foreach ($t in $arr) {
    if ($t.pmStatus -eq "Done") { continue }

    # 1) Immediate notification when a new custom schedule is added via website
    if ($t.isCustom -eq $true -or ([string]$t.id).StartsWith("CUSTOM-")) {
      $newKey = "NEW-SCHED|$unitName|$($t.id)"
      $alreadySentAll = $true
      foreach ($r in $numbers) {
        if (-not $sentKeys.Contains("$newKey|$($r.phone)")) { $alreadySentAll = $false; break }
      }
      if (-not $alreadySentAll) {
        $newMsg = "*[JADWAL PM BARU - $unitName]*`nSite: *$($t.siteCode) ($($t.location))*`nPekerjaan: *$($t.task)*`nEquipment: $($t.equipment) | Periode: $($t.period)`nJadwal: $($t.week) ($($t.startDate) s/d $($t.endDate))`nEksekutor: $($t.executor)`n`nMohon dipersiapkan & dilakukan tindak lanjut sesuai jadwal."
        $totalSent += Broadcast-ToUnit $unitName $numbers $newMsg $newKey
      }
    }

    # 2) Scheduled / due / overdue check
    if (-not $t.endDate) { continue }
    $ed = [datetime]::MinValue
    if (-not [datetime]::TryParseExact([string]$t.endDate, "yyyy-MM-dd", [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$ed)) { continue }
    $diff = ($ed - $todayDt).Days
    if ($diff -le $RemDays) {
      $dueType = if ($diff -lt 0) { "OVERDUE ($([Math]::Abs($diff)) hari)" } elseif ($diff -eq 0) { "JATUH TEMPO HARI INI" } else { "H-$diff" }
      $dueList.Add([PSCustomObject]@{ task = $t; dueType = $dueType; diff = $diff })
    }
  }

  # Daily digest per unit to ALL configured numbers (4+ supported)
  if ($dueList.Count -gt 0) {
    $sorted = @($dueList | Sort-Object diff)
    $topLines = ($sorted | Select-Object -First 10 | ForEach-Object {
      "- [$($_.task.siteCode)] $($_.task.task) | Batas: $($_.task.endDate) ($($_.dueType))"
    }) -join "`n"
    $more = if ($sorted.Count -gt 10) { "`n...dan $($sorted.Count - 10) jadwal lainnya." } else { "" }
    $digestMsg = "*[AUTO-REMINDER MAINTENANCE $unitName]*`nTanggal: $todayStr`nTotal Jatuh Tempo / Overdue: $($sorted.Count) jadwal`n`n$topLines$more`n`nMohon segera ditindaklanjuti & update status realisasi."
    $digestKey = "DIGEST|$unitName|$todayStr"
    $totalSent += Broadcast-ToUnit $unitName $numbers $digestMsg $digestKey
  }
}

if (-not $DryRun) {
  Save-SentState @($sentKeys)
}
Write-Output "WA auto-notify selesai. Terkirim: $totalSent pesan (SNT: $($sntNumbers.Count) nomor, SNL: $($snlNumbers.Count) nomor)."
