<#
  PeerTute - local dev PostgreSQL control (portable, no admin, no system service).

  Uses the portable EDB binaries unpacked into .dev/pgsql and a cluster in
  .dev/pgdata (both gitignored), listening on 127.0.0.1:5433. Trust auth is used
  because this only ever listens on loopback for local development.

  Usage (from anywhere):
    powershell -File db/scripts/pg-dev.ps1 init      # one-time: create the cluster + role + db
    powershell -File db/scripts/pg-dev.ps1 start
    powershell -File db/scripts/pg-dev.ps1 stop
    powershell -File db/scripts/pg-dev.ps1 status
#>
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('init', 'start', 'stop', 'status', 'createdb')]
  [string]$Command
)

$ErrorActionPreference = 'Stop'

$root    = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')).Path
$dev     = Join-Path $root '.dev'
$pgBin   = Join-Path $dev 'pgsql\bin'
$pgData  = Join-Path $dev 'pgdata'
$logFile = Join-Path $dev 'pg.log'
$port    = 5433

$initdb = Join-Path $pgBin 'initdb.exe'
$pgCtl  = Join-Path $pgBin 'pg_ctl.exe'
$psql   = Join-Path $pgBin 'psql.exe'

function Assert-Binaries {
  if (-not (Test-Path $pgCtl)) {
    throw "Portable Postgres not found at $pgBin. Unpack the EDB binaries into .dev\pgsql first."
  }
}

function Start-Cluster {
  & $pgCtl -D $pgData -o "-p $port" -l $logFile -w start
}

function Ensure-RoleAndDb {
  # Idempotent: create the peertute role + database if missing. Connect as the
  # 'postgres' superuser to the default db. "already exists" errors are tolerated.
  $roleOut = & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='peertute'"
  $roleExists = "$roleOut".Trim()
  if ($roleExists -ne '1') {
    & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -c "CREATE ROLE peertute LOGIN PASSWORD 'peertute'"
    Write-Output 'Created role peertute.'
  } else {
    Write-Output 'Role peertute already exists.'
  }

  $dbOut = & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='peertute'"
  $dbExists = "$dbOut".Trim()
  if ($dbExists -ne '1') {
    & $psql -h 127.0.0.1 -p $port -U postgres -d postgres -c "CREATE DATABASE peertute OWNER peertute"
    Write-Output 'Created database peertute (owner peertute).'
  } else {
    Write-Output 'Database peertute already exists.'
  }
}

switch ($Command) {
  'init' {
    Assert-Binaries
    if (Test-Path (Join-Path $pgData 'PG_VERSION')) {
      Write-Output "Cluster already initialised at $pgData - skipping initdb."
    } else {
      New-Item -ItemType Directory -Force -Path $pgData | Out-Null
      & $initdb -D $pgData -U postgres --auth=trust --encoding=UTF8 --locale=C
      Write-Output "Initialised cluster at $pgData"
    }
    Start-Cluster
    Ensure-RoleAndDb
    Write-Output "Postgres up on 127.0.0.1:$port"
  }
  'start'    { Assert-Binaries; Start-Cluster }
  'stop'     { Assert-Binaries; & $pgCtl -D $pgData stop -m fast }
  'status'   { Assert-Binaries; & $pgCtl -D $pgData status }
  'createdb' { Assert-Binaries; Ensure-RoleAndDb }
}
