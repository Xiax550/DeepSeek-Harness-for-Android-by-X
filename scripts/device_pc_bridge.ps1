<#
.SYNOPSIS
  Runs the desktop side of DHA against a real phone through an adb tunnel.

.DESCRIPTION
  Starts the signed instrumentation in pcBridge mode, forwards the phone's bridge
  port to 18777, then runs dha-next/scripts/pc-bridge-check.mjs in four modes:
  status (read), swipe (write), withdraw (cancel) and memory (bi-directional sync).
  Approval dialogs are tapped with uiautomator, exactly as a person would.
#>
[CmdletBinding()]
param(
    [string]$Workspace = 'G:\DHA 2.0',
    [int]$Port = 18777,
    [int]$MemoryPort = 18778
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
if (-not (Test-Path $adb)) { throw "adb not found: $adb" }
$node = (Get-Command node -ErrorAction Stop).Source
$evidence = Join-Path $Workspace 'android\build\device-evidence\dha2-pc-bridge'
New-Item -ItemType Directory -Force -Path $evidence | Out-Null
$log = Join-Path $evidence 'instrumentation.log'
if (Test-Path $log) { Remove-Item $log -Force }

function Tap-Allow {
    for ($attempt = 0; $attempt -lt 12; $attempt++) {
        & $adb shell uiautomator dump /sdcard/bridge-ui.xml 2>$null | Out-Null
        $xml = (& $adb shell cat /sdcard/bridge-ui.xml 2>$null) -join ''
        foreach ($label in @('仅允许这一次', '仅这一次，允许操作')) {
            foreach ($fragment in ($xml -split '<node')) {
                if ($fragment -notmatch [regex]::Escape($label)) { continue }
                $bounds = [regex]::Match($fragment, 'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"')
                if (-not $bounds.Success) { continue }
                $x = ([int]$bounds.Groups[1].Value + [int]$bounds.Groups[3].Value) / 2
                $y = ([int]$bounds.Groups[2].Value + [int]$bounds.Groups[4].Value) / 2
                & $adb shell input tap $x $y | Out-Null
                Write-Host "  tapped '$label' at $x,$y"
                return $true
            }
        }
        Start-Sleep -Milliseconds 700
    }
    return $false
}

function Show-App {
    # A background plugin can steal focus; the approval UI only exists while the
    # app is the foreground activity, so put it back before every request.
    & $adb shell input keyevent KEYCODE_WAKEUP 2>$null | Out-Null
    & $adb shell wm dismiss-keyguard 2>$null | Out-Null
    & $adb shell am start -n 'com.dha.harness/com.dha.harness.MainActivity' 2>$null | Out-Null
    Start-Sleep -Milliseconds 1500
}

function Invoke-NodeMode([string]$mode, [switch]$NeedsTap) {
    Show-App
    $stdout = Join-Path $evidence "$mode.out.json"
    $stderr = Join-Path $evidence "$mode.err.log"
    if (Test-Path $stdout) { Remove-Item $stdout -Force }
    # Start-Process splits a string argument list on spaces, so the script path is quoted here.
    $nodeArgs = '"' + (Join-Path $Workspace 'dha-next\scripts\pc-bridge-check.mjs') + '" ' + $mode
    $process = Start-Process -FilePath $node -ArgumentList $nodeArgs `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru -WindowStyle Hidden
    if ($NeedsTap) {
        Start-Sleep -Seconds 4
        if (-not (Tap-Allow)) {
            Write-Host "  no approval dialog seen for $mode"
            & $adb shell uiautomator dump /sdcard/bridge-ui.xml 2>$null | Out-Null
            $debug = (& $adb shell cat /sdcard/bridge-ui.xml 2>$null) -join ''
            $shown = [regex]::Matches($debug, 'text="([^"]+)"') | ForEach-Object { $_.Groups[1].Value } | Select-Object -First 12
            Write-Host ("  screen said: " + ($shown -join ' | '))
        }
    }
    $process.WaitForExit(120000) | Out-Null
    if (-not $process.HasExited) { $process.Kill(); throw "$mode timed out" }
    $text = if (Test-Path $stdout) { (Get-Content $stdout -Raw).Trim() } else { '' }
    Write-Host "  $mode -> $text"
    if (-not $text) { throw "$mode produced no output" }
    return $text | ConvertFrom-Json
}

Write-Host 'Starting the phone bridge announcement'
$instrumentArgs = @('shell', 'am', 'instrument', '-w', '-e', 'pcBridge', 'true',
    'com.dha.harness.overlaytest/com.dha.harness.overlaytest.OverlayInstrumentation')
$instrumentation = Start-Process -FilePath $adb -ArgumentList $instrumentArgs `
    -RedirectStandardOutput $log -RedirectStandardError (Join-Path $evidence 'instrumentation.err.log') -PassThru -WindowStyle Hidden

$ready = $null
for ($wait = 0; $wait -lt 90 -and -not $ready; $wait++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $log) {
        $text = (Get-Content $log -Raw) -join "`n"
        foreach ($line in ($text -split "`r?`n")) {
            if ($line -match '^PORT=(\d+)') { $ready = [int]$Matches[1] }
        }
    }
}
if (-not $ready) { throw 'The phone never announced its bridge port' }
$text = (Get-Content $log -Raw)
$local = [regex]::Match($text, 'LOCAL=(\S+)').Groups[1].Value
$remote = [regex]::Match($text, 'REMOTE=(\S+)').Groups[1].Value
$memory = [regex]::Match($text, 'MEMORY=(\d+)').Groups[1].Value
if (-not $local -or -not $remote) { throw 'The phone did not publish test credentials' }
if (-not $memory) { throw 'The phone did not publish its memory port' }
Write-Host "Phone bridge on $ready; memory on $memory; forwarding to $Port / $MemoryPort"
& $adb forward "tcp:$Port" "tcp:$ready" | Out-Null
& $adb forward "tcp:$MemoryPort" "tcp:$memory" | Out-Null
$env:DHA_BRIDGE_URL = "http://127.0.0.1:$Port"
$env:DHA_MEMORY_URL = "http://127.0.0.1:$MemoryPort"
$env:DHA_LOCAL_TOKEN = $local
$env:DHA_REMOTE_TOKEN = $remote

$results = [ordered]@{}
try {
    $results.status = Invoke-NodeMode 'status' -NeedsTap
    $results.swipe = Invoke-NodeMode 'swipe' -NeedsTap
    $results.withdraw = Invoke-NodeMode 'withdraw'
    $results.memory = Invoke-NodeMode 'memory'
    if (-not $results.status.ok) { throw 'desktop could not read the phone status' }
    if (-not $results.swipe.ok -or $results.swipe.risk -ne 'write') { throw 'desktop write did not run' }
    if (-not $results.withdraw.refused) { throw 'a withdrawn request was not refused' }
    if (-not $results.memory.ok) { throw 'memory did not sync over the tunnel' }
    $summary = ($results.GetEnumerator() | ForEach-Object { "$($_.Key)=ok" }) -join ' '
} catch {
    $summary = "FAILED: $($_.Exception.Message)"
} finally {
    & $adb forward --remove "tcp:$Port" | Out-Null
    & $adb forward --remove "tcp:$MemoryPort" | Out-Null
}

Push-Location (Join-Path $Workspace 'android')
try {
    & $adb shell "echo '$summary' > /sdcard/Android/data/com.dha.harness/files/test-artifacts/pc-bridge.done"
} finally { Pop-Location }

$instrumentation.WaitForExit(300000) | Out-Null
Write-Host '--- phone side ---'
if (Test-Path $log) { Get-Content $log | Select-Object -Last 12 }
[pscustomobject]@{ summary = $summary; status = $results['status']; swipe = $results['swipe']; withdraw = $results['withdraw']; memory = $results['memory'] } |
    ConvertTo-Json -Depth 6 | Set-Content -Path (Join-Path $evidence 'desktop-result.json') -Encoding UTF8
if ($summary -like 'FAILED*') { throw $summary }
