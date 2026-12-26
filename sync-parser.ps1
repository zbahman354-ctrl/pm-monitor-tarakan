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

$DefaultShareLink = "https://ptsntiga-my.sharepoint.com/:x:/g/personal/novitapurwa_ptsntiga_onmicrosoft_com/cQos-2AOyRbITLCh8ZnIsg8ZEgUD1HsN3-LPHhSry-htoo74Zw"
$CombinedUrl = if ($env:SHAREPOINT_URL) { $env:SHAREPOINT_URL } elseif ($env:SNT_SHAREPOINT_URL) { $env:SNT_SHAREPOINT_URL } else { "$DefaultShareLink`?download=1" }
$CombinedViewLink = if ($env:SHAREPOINT_VIEW_URL) { $env:SHAREPOINT_VIEW_URL } else { $DefaultShareLink }

$WorkbookFile = Join-Path $CacheDir "schedule_latest.xlsx"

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
  $cookieFile = "$destFile.cookies"
  try {
    $curlCmd = Get-Command "curl.exe" -ErrorAction SilentlyContinue
    if (-not $curlCmd) { $curlCmd = Get-Command "curl" -ErrorAction SilentlyContinue }
    if ($curlCmd -and $curlCmd.CommandType -eq "Application") {
      & $curlCmd.Source -sSL -c $cookieFile -b $cookieFile -A "Mozilla/5.0" --max-time 180 -o $tmpFile $url
      if ($LASTEXITCODE -ne 0) { throw "curl exited with code $LASTEXITCODE" }
    } else {
      $iwrParams = @{
        Uri                = $url
        OutFile            = $tmpFile
        MaximumRedirection = 10
        TimeoutSec         = 180
        SessionVariable    = "spSession"
        UserAgent          = "Mozilla/5.0"
      }
      if ($PSVersionTable.PSVersion.Major -lt 6) {
        $iwrParams["UseBasicParsing"] = $true
      }
      Invoke-WebRequest @iwrParams
    }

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
  } finally {
    Remove-Item -Force -ErrorAction SilentlyContinue $cookieFile
  }
}

if (-not $UseCacheOnly) {
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
  } catch {}
  Invoke-SafeDownload $CombinedUrl $WorkbookFile "Schedule_PM_GOM_2027"
}

$MonthMap = @{
  "January" = "Januari"; "February" = "Februari"; "March" = "Maret"
  "April" = "April"; "May" = "Mei"; "June" = "Juni"
  "July" = "Juli"; "August" = "Agustus"; "September" = "September"
  "October" = "Oktober"; "November" = "November"; "December" = "Desember"
}

function Convert-ExcelDate([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return "" }
  $t = $raw.Trim()
  if ($t -eq "#N/A" -or $t -eq "-" -or $t -eq "0") { return "" }
  $num = 0.0
  if ([double]::TryParse($t, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$num)) {
    if ($num -gt 40000 -and $num -lt 65000) {
      return [datetime]::FromOADate($num).ToString("yyyy-MM-dd")
    }
  }
  foreach ($fmt in @("dd/MM/yyyy","d/M/yyyy","yyyy-MM-dd","dd-MM-yyyy","MM/dd/yyyy","M/d/yyyy")) {
    $dt = [datetime]::MinValue
    if ([datetime]::TryParseExact($t, $fmt, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None, [ref]$dt)) {
      return $dt.ToString("yyyy-MM-dd")
    }
  }
  return ""
}

function Read-SharedStrings($zip) {
  $ss = New-Object System.Collections.Generic.List[string]
  $ssEntry = $zip.GetEntry("xl/sharedStrings.xml")
  if (-not $ssEntry) { return $ss }
  $stream = $ssEntry.Open()
  $xr = [System.Xml.XmlReader]::Create($stream)
  try {
    $inSi = $false
    $inT = $false
    $sb = New-Object System.Text.StringBuilder
    while ($xr.Read()) {
      switch ($xr.NodeType) {
        ([System.Xml.XmlNodeType]::Element) {
          if ($xr.LocalName -eq "si") { $inSi = $true; [void]$sb.Clear() }
          elseif ($inSi -and $xr.LocalName -eq "t") { $inT = $true }
        }
        ([System.Xml.XmlNodeType]::Text) {
          if ($inSi -and $inT) { [void]$sb.Append($xr.Value) }
        }
        ([System.Xml.XmlNodeType]::Whitespace) {
          if ($inSi -and $inT) { [void]$sb.Append($xr.Value) }
        }
        ([System.Xml.XmlNodeType]::SignificantWhitespace) {
          if ($inSi -and $inT) { [void]$sb.Append($xr.Value) }
        }
        ([System.Xml.XmlNodeType]::EndElement) {
          if ($xr.LocalName -eq "t") { $inT = $false }
          elseif ($xr.LocalName -eq "si") { $ss.Add($sb.ToString()); $inSi = $false }
        }
      }
    }
  } finally {
    $xr.Close()
    $stream.Dispose()
  }
  return $ss
}

function Read-SheetRows([System.IO.Compression.ZipArchiveEntry]$entry, $ss, [string]$checkEmptyCol, [int]$maxEmptyStreak = 120) {
  $stream = $entry.Open()
  $xr = [System.Xml.XmlReader]::Create($stream)
  $result = New-Object System.Collections.Generic.List[object]
  try {
    $rowNum = 0
    $rowMap = $null
    $curCol = ""
    $curType = ""
    $inVal = $false
    $inInlineText = $false
    $emptyStreak = 0

    while ($xr.Read()) {
      switch ($xr.NodeType) {
        ([System.Xml.XmlNodeType]::Element) {
          $ln = $xr.LocalName
          if ($ln -eq "row") {
            $rAttr = $xr.GetAttribute("r")
            $rowNum = if ($rAttr) { [int]$rAttr } else { $rowNum + 1 }
            $rowMap = @{}
          }
          elseif ($ln -eq "c") {
            $ref = $xr.GetAttribute("r")
            $curCol = if ($ref) { ($ref -replace '\d+', '') } else { "" }
            $curType = $xr.GetAttribute("t")
            $inVal = $false
            $inInlineText = $false
          }
          elseif ($ln -eq "v") {
            $inVal = $true
          }
          elseif ($ln -eq "t" -and $curType -eq "inlineStr") {
            $inInlineText = $true
          }
        }
        ([System.Xml.XmlNodeType]::Text) {
          if ($inVal -and $curCol) {
            if ($curType -eq "s") {
              $idx = 0
              if ([int]::TryParse($xr.Value, [ref]$idx) -and $idx -ge 0 -and $idx -lt $ss.Count) {
                $rowMap[$curCol] = $ss[$idx]
              }
            } else {
              $rowMap[$curCol] = $xr.Value.Trim()
            }
          }
          elseif ($inInlineText -and $curCol) {
            if ($rowMap.ContainsKey($curCol)) { $rowMap[$curCol] += $xr.Value }
            else { $rowMap[$curCol] = $xr.Value }
          }
        }
        ([System.Xml.XmlNodeType]::EndElement) {
          $ln = $xr.LocalName
          if ($ln -eq "v") { $inVal = $false }
          elseif ($ln -eq "t") { $inInlineText = $false }
          elseif ($ln -eq "c") { $curCol = ""; $curType = ""; $inVal = $false; $inInlineText = $false }
          elseif ($ln -eq "row" -and $null -ne $rowMap) {
            $hasKey = ($rowMap.ContainsKey($checkEmptyCol) -and -not [string]::IsNullOrWhiteSpace([string]$rowMap[$checkEmptyCol]))
            if ($hasKey) {
              $emptyStreak = 0
              $result.Add(@{ r = $rowNum; m = $rowMap })
            } elseif ($rowNum -gt 2) {
              $emptyStreak++
              if ($emptyStreak -ge $maxEmptyStreak) {
                return $result
              }
            }
            $rowMap = $null
          }
        }
      }
    }
  } finally {
    $xr.Close()
    $stream.Dispose()
  }
  return $result
}

function Parse-UnitTasks($rows, [string]$unit, [string]$sheetName) {
  $tasks = New-Object System.Collections.Generic.List[object]
  foreach ($rec in $rows) {
    $rNum = [int]$rec.r
    if ($rNum -lt 2) { continue }
    $m = $rec.m

    $taskName = if ($m["B"]) { ([string]$m["B"]).Trim() } else { "" }
    if ([string]::IsNullOrWhiteSpace($taskName) -or $taskName -eq "#N/A" -or $taskName -eq "pekerjaan") { continue }

    $startDate = Convert-ExcelDate ([string]$m["N"])
    $endDate = Convert-ExcelDate ([string]$m["O"])
    # If rescheduled and PM Start/End dates exist, prefer them
    $resched = if ($m["AA"]) { ([string]$m["AA"]).Trim() } else { "No" }
    $pmStart = Convert-ExcelDate ([string]$m["AD"])
    $pmEnd = Convert-ExcelDate ([string]$m["AE"])
    if ($resched -eq "Yes" -and ($pmStart -or $pmEnd)) {
      if ($pmStart) { $startDate = $pmStart }
      if ($pmEnd) { $endDate = $pmEnd }
    }
    if ([string]::IsNullOrWhiteSpace($startDate) -and [string]::IsNullOrWhiteSpace($endDate)) { continue }

    $monthRaw = if ($m["K"]) { ([string]$m["K"]).Trim() } else { "" }
    $monthName = if ($MonthMap.ContainsKey($monthRaw)) { $MonthMap[$monthRaw] } else { $monthRaw }

    $weekCode = if ($m["L"]) { ([string]$m["L"]).Trim().ToUpper() } else { "" }
    if ($resched -eq "Yes" -and $m["AC"]) {
      $weekCode = ([string]$m["AC"]).Trim().ToUpper()
    }

    $execName = if ($m["AG"]) { ([string]$m["AG"]).Trim() } else { "" }
    $execGroup = if ($m["V"]) { ([string]$m["V"]).Trim() } elseif ($m["U"]) { ([string]$m["U"]).Trim() } else { "" }
    $executor = if ($execName -and $execName -ne "-") { $execName } elseif ($execGroup) { $execGroup } else { "" }

    $tasks.Add(@{
      id = "$unit-$($sheetName -replace '\s+','')-$rNum"
      unit = $unit
      sheet = $sheetName
      task = $taskName
      period = if ($m["D"]) { ([string]$m["D"]).Trim() } elseif ($m["C"]) { ([string]$m["C"]).Trim() } else { "" }
      periodePm = if ($m["C"]) { ([string]$m["C"]).Trim() } else { "" }
      equipment = if ($m["E"]) { ([string]$m["E"]).Trim() } else { "General" }
      activity = if ($m["F"]) { ([string]$m["F"]).Trim() } else { "" }
      month = $monthName
      week = $weekCode
      startDate = $startDate
      endDate = $endDate
      location = if ($m["Q"]) { ([string]$m["Q"]).Trim() } else { "Tarakan" }
      siteCode = if ($m["R"]) { ([string]$m["R"]).Trim() } else { $sheetName }
      reschedule = $resched
      rescheduleNote = if ($m["AB"]) { ([string]$m["AB"]).Trim() } else { "" }
      shift = if ($m["AF"]) { ([string]$m["AF"]).Trim() } else { "" }
      executor1 = if ($m["U"]) { ([string]$m["U"]).Trim() } else { "" }
      executor2 = $execName
      executor = $executor
      realizationDate = Convert-ExcelDate ([string]$m["AH"])
      timeliness = if ($m["AI"]) { ([string]$m["AI"]).Trim() } else { "" }
      reportType = if ($m["Y"]) { ([string]$m["Y"]).Trim() } else { "" }
      reportNo = if ($m["Z"]) { ([string]$m["Z"]).Trim() } else { "" }
      nextcloud = if ($m["AK"]) { ([string]$m["AK"]).Trim() } else { "" }
      pmStatus = if ($m["AL"]) { ([string]$m["AL"]).Trim() } else { "" }
      reportDate = Convert-ExcelDate ([string]$m["AJ"])
      reviewDate = ""
      signedDate = ""
      pic = if ($m["S"]) { ([string]$m["S"]).Trim() } else { "" }
      reviewStatus = if ($m["W"]) { ([string]$m["W"]).Trim() } else { "" }
      notes = if ($m["AM"]) { ([string]$m["AM"]).Trim() } else { "" }
    })
  }
  return $tasks
}

$zip = [System.IO.Compression.ZipFile]::OpenRead($WorkbookFile)
try {
  $ss = Read-SharedStrings $zip

  $sr = New-Object System.IO.StreamReader($zip.GetEntry("xl/workbook.xml").Open())
  [xml]$wb = $sr.ReadToEnd(); $sr.Close()
  $sr = New-Object System.IO.StreamReader($zip.GetEntry("xl/_rels/workbook.xml.rels").Open())
  [xml]$rels = $sr.ReadToEnd(); $sr.Close()

  $relMap = @{}
  foreach ($r in $rels.Relationships.Relationship) { $relMap[$r.Id] = $r.Target }

  function Get-SheetEntry([string]$name) {
    $sh = $wb.workbook.sheets.sheet | Where-Object { $_.name -eq $name } | Select-Object -First 1
    if (-not $sh) { return $null }
    $rid = $sh.GetAttribute("id", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
    $target = "xl/" + ($relMap[$rid].TrimStart("/"))
    if ($target -like "xl/xl/*") { $target = $target.Substring(3) }
    return $zip.GetEntry($target)
  }

  $weeks = New-Object System.Collections.Generic.List[object]
  $weekEntry = Get-SheetEntry "Week"
  if ($weekEntry) {
    $weekRows = Read-SheetRows $weekEntry $ss "B" 20
    foreach ($rec in $weekRows) {
      if ([int]$rec.r -lt 2) { continue }
      $m = $rec.m
      $wCode = ([string]$m["B"]).Trim().ToUpper()
      if (-not $wCode -or $wCode -eq "WEEK") { continue }
      $weeks.Add(@{
        week = $wCode
        startDate = Convert-ExcelDate ([string]$m["C"])
        endDate = Convert-ExcelDate ([string]$m["D"])
        note = $(if ($m["E"]) { ([string]$m["E"]).Trim() } else { "" })
      })
    }
  }

  $sntEntry = Get-SheetEntry "GW05"
  if (-not $sntEntry) { throw "Sheet 'GW05' (SNT) tidak ditemukan dalam workbook." }
  $sntRows = Read-SheetRows $sntEntry $ss "B" 120
  $sntTasks = Parse-UnitTasks $sntRows "SNT" "GW05"

  $snlEntry = Get-SheetEntry "TRK"
  if (-not $snlEntry) { throw "Sheet 'TRK' (SNL) tidak ditemukan dalam workbook." }
  $snlRows = Read-SheetRows $snlEntry $ss "B" 120
  $snlTasks = Parse-UnitTasks $snlRows "SNL" "TRK"
} finally {
  $zip.Dispose()
}

$CustomPath = Join-Path $DataDir "custom-schedules.json"
if (Test-Path $CustomPath) {
  try {
    $rawCustom = [System.IO.File]::ReadAllText($CustomPath, [System.Text.UTF8Encoding]::new($false))
    if (-not [string]::IsNullOrWhiteSpace($rawCustom)) {
      $customItems = @($rawCustom | ConvertFrom-Json)
      foreach ($ci in $customItems) {
        if ($ci.unit -eq "SNT") { $sntTasks.Add($ci) }
        elseif ($ci.unit -eq "SNL") { $snlTasks.Add($ci) }
      }
    }
  } catch {}
}

$payload = @{
  meta = @{
    scope = "Gateway Tarakan (SNT GW05 & SNL TRK) — Schedule 2027"
    lastSyncAt = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
    sntLink = $CombinedViewLink
    snlLink = $CombinedViewLink
    sntSheet = "GW05"
    snlSheet = "TRK"
    sntCount = $sntTasks.Count
    snlCount = $snlTasks.Count
  }
  weeks = $weeks
  snt = $sntTasks
  snl = $snlTasks
}

$json = $payload | ConvertTo-Json -Depth 6 -Compress
$jsonPath = Join-Path $DataDir "pm-data.json"
$jsPath = Join-Path $DataDir "pm-data.js"
[System.IO.File]::WriteAllText($jsonPath, $json, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($jsPath, "window.__PM_INITIAL_DATA__ = $json;", [System.Text.UTF8Encoding]::new($false))

Write-Output "Synced successfully: SNT(GW05)=$($sntTasks.Count), SNL(TRK)=$($snlTasks.Count), Weeks=$($weeks.Count)"
