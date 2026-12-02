$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
& node packages/host/bin/dha-host.mjs
exit $LASTEXITCODE
