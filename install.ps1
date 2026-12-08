$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Error "Node.js 18+ is required."
    exit 1
}
& $node.Source (Join-Path $PSScriptRoot 'scripts/install.mjs') @args
exit $LASTEXITCODE
