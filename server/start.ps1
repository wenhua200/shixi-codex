# Starts the Shixi Codex backend with the bundled or system Node.js runtime.
$ErrorActionPreference = 'Stop'
$serverDir = $PSScriptRoot

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } else { $null }
if (-not $nodePath) {
    $candidates = @(
        (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'),
        (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe')
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) { $nodePath = $candidate; break }
    }
}
if (-not $nodePath) {
    Write-Host 'Node.js was not found. Install Node.js 24.x (or 22.5+) and try again.' -ForegroundColor Red
    exit 1
}

Write-Host "Starting Shixi Codex backend with $nodePath"
Set-Location -LiteralPath $serverDir
& $nodePath 'src\server.mjs'
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
