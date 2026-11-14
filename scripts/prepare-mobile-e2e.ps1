param(
  [string]$BackendPath = (Join-Path $PSScriptRoot "..\..\Water-Billing-System")
)

$ErrorActionPreference = "Stop"
$backend = (Resolve-Path $BackendPath).Path
$python = $null
$pythonCandidates = @(
  (Join-Path $backend ".venv\Scripts\python.exe"),
  (Join-Path $backend "venv\Scripts\python.exe"),
  "python"
)
foreach ($candidate in $pythonCandidates) {
  if ($candidate -eq "python" -or (Test-Path $candidate)) {
    & $candidate -c "import django" 2>$null
    if ($LASTEXITCODE -eq 0) {
      $python = $candidate
      break
    }
  }
}
if (-not $python) {
  throw "No Python environment with Django was found in $backend"
}

Push-Location $backend
try {
  & $python manage.py migrate --noinput
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & $python manage.py seed_demo_data
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & $python (Join-Path $PSScriptRoot "seed-mobile-e2e.py") --backend $backend
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}

Write-Host "Start the controlled API with: python manage.py runserver 0.0.0.0:8000"
