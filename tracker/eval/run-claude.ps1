# Compares the regex with Claude on the labeled emails: runs the plain eval and the three Claude modes.
# Asks for your Anthropic API key with hidden input and keeps it only in this script's own environment for the
# run: never printed, never written to a file, removed when the script ends (even if it fails).
# Results go to claude-eval-results.txt in your temp folder.
#
#   & .\eval\run-claude.ps1                         (from the tracker folder)
#   & .\eval\run-claude.ps1 -Model claude-haiku-5-5   to compare a cheaper model
param([string]$Model = '')

$tracker = Split-Path -Parent $PSScriptRoot
$out = Join-Path $env:TEMP 'claude-eval-results.txt'

$secure = Read-Host 'Paste your Anthropic API key and press Enter (input is hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:ANTHROPIC_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if (-not $env:ANTHROPIC_API_KEY) { Write-Host 'No key entered.'; exit 1 }
if ($Model) { $env:CLAUDE_MODEL = $Model }

Push-Location $tracker
try {
  Set-Content -Path $out -Value "Claude eval run $(Get-Date)" -Encoding utf8
  foreach ($script in 'eval', 'eval:claude-only', 'eval:claude', 'eval:hybrid-claude') {
    Write-Host "`n===== npm run $script =====" -ForegroundColor Cyan
    Add-Content -Path $out -Value "`n===== npm run $script =====" -Encoding utf8
    # cmd merges stderr (token counts) into stdout without PowerShell turning it into error records.
    cmd /c "npm run --silent $script 2>&1" | ForEach-Object { Write-Host $_; Add-Content -Path $out -Value $_ -Encoding utf8 }
  }
} finally {
  Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:CLAUDE_MODEL -ErrorAction SilentlyContinue
  Pop-Location
}
Write-Host "`nDone. The key was not saved. Results: $out" -ForegroundColor Green
