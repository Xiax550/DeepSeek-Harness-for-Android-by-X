$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$destination = Join-Path (Split-Path -Parent $root) ("DHA-Windows-alpha-" + $stamp)
if (Test-Path -LiteralPath $destination) { throw "Destination exists" }
New-Item -ItemType Directory -Path $destination | Out-Null
Copy-Item -Path (Join-Path $root "node_modules/electron/dist/*") -Destination $destination -Recurse
$app = Join-Path $destination "resources/app"
New-Item -ItemType Directory -Path $app -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $root "packages") -Destination $app -Recurse
Copy-Item -LiteralPath (Join-Path $root "package.json") -Destination $app
$manifest = Get-Content -LiteralPath (Join-Path $app "package.json") -Raw | ConvertFrom-Json
$manifest | Add-Member -NotePropertyName main -NotePropertyValue "packages/desktop/main.cjs" -Force
$manifest | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $app "package.json") -Encoding UTF8
Rename-Item -LiteralPath (Join-Path $destination "electron.exe") -NewName "DHA.exe"
Write-Output $destination
