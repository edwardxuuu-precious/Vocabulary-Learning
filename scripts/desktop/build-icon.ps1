$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Join-Path $PSScriptRoot '..\..')
try {
  & node --import tsx scripts/desktop/build-icon.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Icon export failed.' }
} finally {
  Pop-Location
}
