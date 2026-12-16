param([ValidateSet('Iniciar','Parar','Status')][string]$Acao='Status')
$ErrorActionPreference='Stop'
$projeto=Split-Path -Parent $PSScriptRoot
$dados=Join-Path $projeto '.local\postgres-teste-recuperado'
if (-not (Test-Path -LiteralPath (Join-Path $dados 'PG_VERSION'))) { throw 'Banco local não inicializado.' }
$versao=(Get-Content -LiteralPath (Join-Path $dados 'PG_VERSION') -Raw).Trim()
$controle=Join-Path $env:ProgramFiles "PostgreSQL\$versao\bin\pg_ctl.exe"
if (-not (Test-Path -LiteralPath $controle)) { throw "PostgreSQL $versao não encontrado." }
switch($Acao){
  'Iniciar' {
    & $controle -D $dados status *> $null
    if($LASTEXITCODE -eq 0){Write-Output 'Banco de testes já está ativo em 127.0.0.1:55432.';exit 0}
    & $controle -D $dados -l (Join-Path $projeto '.local\postgres-teste-recuperado.log') -o '-h 127.0.0.1 -p 55432' -w start
  }
  'Parar' { & $controle -D $dados -m fast -w stop }
  'Status' { & $controle -D $dados status }
}
exit $LASTEXITCODE
