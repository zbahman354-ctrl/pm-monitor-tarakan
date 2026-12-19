param(
  [switch]$UseCacheOnly
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DataDir = Join-Path $RootDir "data"
$CacheDir = Join-Path $DataDir "cache"
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null

$SntUrl = if ($env:SNT_SHAREPOINT_URL) { $env:SNT_SHAREPOINT_URL } else { "https://ptsntiga-my.sharepoint.com/:x:/g/personal/novitapurwa_ptsntiga_onmicrosoft_com/IQCGYxWoiRZ4TLgw74q0x1S_AQqt3Aepk0IMcRLhc3LYNXU?e=1&download=1" }
$SnlUrl = if ($env:SNL_SHAREPOINT_URL) { $env:SNL_SHAREPOINT_URL } else { "https://ptsntiga-my.sharepoint.com/:x:/g/personal/novitapurwa_ptsntiga_onmicrosoft_com/IQAjFnVZxH1-RbNCDiG6aoxoAdPiNoB7ipj8k-VpdbUA50Q?e=1&download=1" }

$SntShareLink = if ($env:SNT_SHAREPOINT_VIEW_URL) { $env:SNT_SHAREPOINT_VIEW_URL } else { "https://ptsntiga-my.sharepoint.com/:x:/g/personal/novitapurwa_ptsntiga_onmicrosoft_com/IQCGYxWoiRZ4TLgw74q0x1S_AQqt3Aepk0IMcRLhc3LYNXU?rtime=F7gwqrVH3kg" }
$SnlShareLink = if ($env:SNL_SHAREPOINT_VIEW_URL) { $env:SNL_SHAREPOINT_VIEW_URL } else { "https://ptsntiga-my.sharepoint.com/:x:/g/personal/novitapurwa_ptsntiga_onmicrosoft_com/IQAjFnVZxH1-RbNCDiG6aoxoAdPiNoB7ipj8k-VpdbUA50Q?rtime=T5aEDhcA30g" }

$SntFile = Join-Path $CacheDir "snt_latest.xlsx"
$SnlFile = Join-Path $CacheDir "snl_latest.xlsx"

function Test-ValidXlsx([string]$filePath) {
  if (-not (Test-Path $filePath)) { return $false }
  try {
    $fs = [System.IO.File]::OpenRead($filePath)
    try {
      if ($fs.Length -lt 1024) { return $false }
      $b0 = $fs.ReadByte()
      $b1 = $fs.ReadByte()
      return ($b0 -eq 0x50 -and $b1 -eq 0x4B)
    } finally {
      $fs.Dispose()
    }
  } catch {
    return $false
  }
}

function Invoke-SafeDownload([string]$url, [string]$destFile, [string]$label) {
  $tmpFile = "$destFile.tmp"
  try {
    $iwrParams = @{
      Uri                = $url
      OutFile            = $tmpFile
      MaximumRedirection = 10
      TimeoutSec         = 45
    }
    if ($PSVersionTable.PSVersion.Major -lt 6) {
      $iwrParams["UseBasicParsing"] = $true
    }
    Invoke-WebRequest @iwrParams
    if (-not (Test-ValidXlsx $tmpFile)) {
      Remove-Item -Force -ErrorAction SilentlyContinue $tmpFile
      throw "Downloaded content for $label is not a valid .xlsx file"
    }
    Move-Item -Force $tmpFile $destFile
  } catch {
    Remove-Item -Force -ErrorAction SilentlyContinue $tmpFile
    if (-not (Test-ValidXlsx $destFile)) {
      throw "Failed to download $label file: $($_.Exception.Message)"
    }
    Write-Warning "Using cached $label file due to download error: $($_.Exception.Message)"
  }
}

if (-not $UseCacheOnly) {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
  } catch {}
  Invoke-SafeDownload $SntUrl $SntFile "SNT"
  Invoke-SafeDownload $SnlUrl $SnlFile "SNL"
}

function Convert-ExcelDate([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return "" }
  $t = $raw.Trim()
  if ($t -eq "#N/A" -or $t -eq "-" -or $t -eq "0") { return "" }
  $num = 0.0
  if ([double]::TryParse($t, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$num)) {
    if ($num -gt 40000 -and $num -lt 60000) {
      return [datetime]::FromOADate($num).ToString("yyyy-MM-dd")
    }
  }
  foreach ($fmt in @("dd/MM/yyyy","d/M/yyyy","yyyy-MM-dd","dd-MM-yyyy","MM/dd/yyyy")) {
    $dt = [datetime]::MinValue
    if ([datetime]::TryParseExact($t, $fmt, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$dt)) {
      return $dt.ToString("yyyy-MM-dd")
    }
  }
  return ""
}

function Get-CellText($cell, $ss) {
  if ($null -eq $cell) { return "" }
  $t = $cell.t
  if ($t -eq "s") {
    $vNode = $cell.v
    if ($vNode -is [string]) { return $ss[[int]$vNode] }
    if ($vNode -and $vNode.'#text') { return $ss[[int]$vNode.'#text'] }
    return ""
  }
  if ($t -eq "inlineStr") {
    if ($cell.is -and $cell.is.t) {
      if ($cell.is.t -is [string]) { return $cell.is.t }
      if ($cell.is.t.'#text') { return $cell.is.t.'#text' }
    }
    return ""
  }
  $v = $cell.v
  if ($null -eq $v) { return "" }
  if ($v -is [string]) { return $v.Trim() }
  if ($v.'#text') { return ($v.'#text').ToString().Trim() }
  return ""
}

function Parse-Workbook([string]$path, [string]$unit) {
  $zip = [System.IO.Compression.ZipFile]::OpenRead($path)
  try {
    $ss = New-Object System.Collections.Generic.List[string]
    $ssEntry = $zip.GetEntry("xl/sharedStrings.xml")
    if ($ssEntry) {
      $sr = New-Object System.IO.StreamReader($ssEntry.Open())
      [xml]$ssXml = $sr.ReadToEnd(); $sr.Close()
      foreach ($si in $ssXml.sst.si) {
        if ($si.t -is [string]) { $ss.Add($si.t) }
        elseif ($si.t -and $si.t.'#text') { $ss.Add($si.t.'#text') }
        elseif ($si.r) {
          $sb = New-Object System.Text.StringBuilder
          foreach ($run in $si.r) {
            if ($run.t -is [string]) { [void]$sb.Append($run.t) }
            elseif ($run.t -and $run.t.'#text') { [void]$sb.Append($run.t.'#text') }
          }
          $ss.Add($sb.ToString())
        } else { $ss.Add("") }
      }
    }

    $sr = New-Object System.IO.StreamReader($zip.GetEntry("xl/workbook.xml").Open())
    [xml]$wb = $sr.ReadToEnd(); $sr.Close()
    $sr = New-Object System.IO.StreamReader($zip.GetEntry("xl/_rels/workbook.xml.rels").Open())
    [xml]$rels = $sr.ReadToEnd(); $sr.Close()

    $relMap = @{}
    foreach ($r in $rels.Relationships.Relationship) { $relMap[$r.Id] = $r.Target }

    $weeks = New-Object System.Collections.Generic.List[object]
    $tasks = New-Object System.Collections.Generic.List[object]
    $targetSheets = if ($unit -eq "SNT") { @("Week", "SC GW05") } else { @("Week", "TRK") }

    foreach ($sh in $wb.workbook.sheets.sheet) {
      $sName = $sh.name
      if ($targetSheets -notcontains $sName) { continue }
      $rid = $sh.GetAttribute("id", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
      $target = "xl/" + ($relMap[$rid].TrimStart("/"))
      if ($target -like "xl/xl/*") { $target = $target.Substring(3) }
      $entry = $zip.GetEntry($target)
      if (-not $entry) { continue }

      $sr = New-Object System.IO.StreamReader($entry.Open())
      [xml]$sx = $sr.ReadToEnd(); $sr.Close()
      $rows = $sx.worksheet.sheetData.row

      if ($sName -eq "Week") {
        foreach ($row in $rows) {
          if ([int]$row.r -lt 2) { continue }
          $m = @{}
          foreach ($c in $row.c) {
            $col = ($c.r -replace '\d+','')
            $m[$col] = Get-CellText $c $ss
          }
          if ($m["B"]) {
            $weeks.Add(@{
              week = $m["B"].Trim().ToUpper()
              startDate = Convert-ExcelDate $m["C"]
              endDate = Convert-ExcelDate $m["D"]
              note = $(if ($m["E"]) { $m["E"] } else { "" })
            })
          }
        }
        continue
      }

      foreach ($row in $rows) {
        if ([int]$row.r -lt 3) { continue }
        $m = @{}
        foreach ($c in $row.c) {
          $col = ($c.r -replace '\d+','')
          $m[$col] = Get-CellText $c $ss
        }
        $taskName = $m["A"]
        if ([string]::IsNullOrWhiteSpace($taskName) -or $taskName -eq "#N/A") { continue }

        $startDate = Convert-ExcelDate $m["G"]
        $endDate = Convert-ExcelDate $m["H"]
        if ([string]::IsNullOrWhiteSpace($startDate) -and [string]::IsNullOrWhiteSpace($endDate)) { continue }

        $weekCode = if ($m["E"]) { $m["E"].Trim().ToUpper() } else { "" }
        $monthName = if ($m["D"]) { $m["D"].Trim() } else { "" }
        if ($monthName -eq "January") { $monthName = "Januari" }
        elseif ($monthName -eq "February") { $monthName = "Februari" }
        elseif ($monthName -eq "December") { $monthName = "Desember" }

        if ($unit -eq "SNT") {
          $exec1 = ""
          $exec2 = if ($m["N"]) { $m["N"] } else { "" }
          $realDate = Convert-ExcelDate $m["O"]
          $timeliness = if ($m["P"]) { $m["P"] } else { "" }
          $repType = if ($m["Q"]) { $m["Q"] } else { "" }
          $repNo = if ($m["R"]) { $m["R"] } else { "" }
          $nextcloud = if ($m["S"]) { $m["S"] } else { "" }
          $pmStatus = if ($m["T"]) { $m["T"] } else { "" }
          $reportDate = Convert-ExcelDate $m["U"]
          $reviewDate = Convert-ExcelDate $m["V"]
          $signedDate = Convert-ExcelDate $m["W"]
          $pic = if ($m["X"]) { $m["X"] } else { "" }
          $reviewStatus = if ($m["Y"]) { $m["Y"] } else { "" }
          $notes = if ($m["Z"]) { $m["Z"] } else { "" }
        } else {
          $exec1 = if ($m["N"]) { $m["N"] } else { "" }
          $exec2 = if ($m["O"]) { $m["O"] } else { "" }
          $realDate = Convert-ExcelDate $m["P"]
          $timeliness = if ($m["Q"]) { $m["Q"] } else { "" }
          $repType = if ($m["R"]) { $m["R"] } else { "" }
          $repNo = if ($m["S"]) { $m["S"] } else { "" }
          $nextcloud = if ($m["T"]) { $m["T"] } else { "" }
          $pmStatus = if ($m["U"]) { $m["U"] } else { "" }
          $reportDate = ""
          $reviewDate = ""
          $signedDate = ""
          $pic = ""
          $reviewStatus = ""
          $notes = if ($m["V"]) { $m["V"] } else { "" }
        }

        $executor = if ($exec1 -and $exec2) { "$exec1 - $exec2" } elseif ($exec2) { $exec2 } else { $exec1 }
        if ($executor -eq "t") { $executor = "" }

        $tasks.Add(@{
          id = "$unit-$($sName -replace '\s+','')-$($row.r)"
          unit = $unit
          sheet = $sName
          task = $taskName
          period = if ($m["B"]) { $m["B"] } else { "" }
          equipment = if ($m["C"]) { $m["C"] } else { "General" }
          month = $monthName
          week = $weekCode
          startDate = $startDate
          endDate = $endDate
          location = if ($m["I"]) { $m["I"] } else { $sName }
          siteCode = if ($m["J"]) { $m["J"] } else { $sName }
          reschedule = if ($m["K"]) { $m["K"] } else { "No" }
          rescheduleNote = if ($m["L"]) { $m["L"] } else { "" }
          shift = if ($m["M"]) { $m["M"] } else { "" }
          executor1 = $exec1
          executor2 = $exec2
          executor = $executor
          realizationDate = $realDate
          timeliness = $timeliness
          reportType = $repType
          reportNo = $repNo
          nextcloud = $nextcloud
          pmStatus = $pmStatus
          reportDate = $reportDate
          reviewDate = $reviewDate
          signedDate = $signedDate
          pic = $pic
          reviewStatus = $reviewStatus
          notes = $notes
        })
      }
    }
    return @{ weeks = $weeks; tasks = $tasks }
  } finally {
    $zip.Dispose()
  }
}

$sntParsed = Parse-Workbook $SntFile "SNT"
$snlParsed = Parse-Workbook $SnlFile "SNL"

$CustomPath = Join-Path $DataDir "custom-schedules.json"
if (Test-Path $CustomPath) {
  try {
    $rawCustom = [System.IO.File]::ReadAllText($CustomPath, [System.Text.UTF8Encoding]::new($false))
    if (-not [string]::IsNullOrWhiteSpace($rawCustom)) {
      $customItems = @($rawCustom | ConvertFrom-Json)
      foreach ($ci in $customItems) {
        if ($ci.unit -eq "SNT") { $sntParsed.tasks.Add($ci) }
        elseif ($ci.unit -eq "SNL") { $snlParsed.tasks.Add($ci) }
      }
    }
  } catch {}
}

$payload = @{
  meta = @{
    scope = "Gateway Tarakan (SNT GW05 & SNL TRK)"
    lastSyncAt = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
    sntLink = $SntShareLink
    snlLink = $SnlShareLink
    sntCount = $sntParsed.tasks.Count
    snlCount = $snlParsed.tasks.Count
  }
  weeks = $sntParsed.weeks
  snt = $sntParsed.tasks
  snl = $snlParsed.tasks
}

$json = $payload | ConvertTo-Json -Depth 6 -Compress
$jsonPath = Join-Path $DataDir "pm-data.json"
$jsPath = Join-Path $DataDir "pm-data.js"
[System.IO.File]::WriteAllText($jsonPath, $json, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($jsPath, "window.__PM_INITIAL_DATA__ = $json;", [System.Text.UTF8Encoding]::new($false))

Write-Output "Synced successfully: SNT=$($sntParsed.tasks.Count), SNL=$($snlParsed.tasks.Count), Weeks=$($sntParsed.weeks.Count)"
