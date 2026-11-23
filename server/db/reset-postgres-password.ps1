# Resets the password of the local PostgreSQL user "postgres" (development machine only).
# Run it in a PowerShell opened AS ADMINISTRATOR:
#   powershell -ExecutionPolicy Bypass -File .\db\reset-postgres-password.ps1 -NewPassword 'YourNewPassword1'
# It briefly lets local connections in without a password, changes it, and puts pg_hba.conf back exactly as it was.
param([Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9_-]{8,64}$')][string]$NewPassword)
$ErrorActionPreference = 'Stop'

$service = Get-Service | Where-Object Name -like 'postgresql-x64-*' | Select-Object -First 1
if (-not $service) { throw 'No PostgreSQL service found.' }
$root = Split-Path (Split-Path (Get-CimInstance Win32_Service -Filter "Name='$($service.Name)'").PathName.Trim('"').Split('"')[0]) -Parent
$hba = Join-Path $root 'data\pg_hba.conf'
$psql = Join-Path $root 'bin\psql.exe'
if (-not (Test-Path $hba)) { throw "pg_hba.conf not found at $hba" }

Copy-Item $hba "$hba.bak" -Force
try {
  (Get-Content $hba) -replace '\b(scram-sha-256|md5)\b', 'trust' | Set-Content $hba -Encoding ascii
  Restart-Service $service.Name
  Start-Sleep -Seconds 3
  & $psql -U postgres -h localhost -c "ALTER USER postgres PASSWORD '$NewPassword';"
  if ($LASTEXITCODE -ne 0) { throw 'psql failed.' }
  Write-Host 'Password changed.'
} finally {
  Copy-Item "$hba.bak" $hba -Force
  Restart-Service $service.Name
  Write-Host 'pg_hba.conf restored.'
}
