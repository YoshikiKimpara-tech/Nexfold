# CustomExplorer theme CLI, used by the "custom-explorer-themes" Copilot skill.
# Windows PowerShell 5.1 compatible. ASCII only.
# Theme file: { "name": "<name>", "type": "dark"|"light", "colors": { 12 keys } } saved as <ThemesDir>\<name>.json
# "-Apply" writes <ThemesDir>\.apply with the theme name; the app switches to it when the chat response finishes.
[CmdletBinding()]
param(
  [Parameter(Position = 0)][string]$Command = "list",
  [string]$Name = "",
  [string]$From = "",
  [string]$Type = "",
  [switch]$Apply,
  [string]$Bg = "",
  [string]$BgSecondary = "",
  [string]$BgTertiary = "",
  [string]$BgHover = "",
  [string]$BgSelected = "",
  [string]$BgSelectedInactive = "",
  [string]$Text = "",
  [string]$TextMuted = "",
  [string]$Accent = "",
  [string]$Border = "",
  [string]$Danger = "",
  [string]$DropTarget = ""
)

$ErrorActionPreference = "Stop"
$Utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $Utf8
$ThemesDir = "{{THEMES_DIR}}"
$RefDir = Join-Path "{{SKILL_DIR}}" "reference"

$Keys = @("bg", "bg-secondary", "bg-tertiary", "bg-hover", "bg-selected", "bg-selected-inactive",
  "text", "text-muted", "accent", "border", "danger", "drop-target")
# parameter name -> color key
$ParamMap = [ordered]@{
  Bg = "bg"; BgSecondary = "bg-secondary"; BgTertiary = "bg-tertiary"; BgHover = "bg-hover";
  BgSelected = "bg-selected"; BgSelectedInactive = "bg-selected-inactive"; Text = "text"; TextMuted = "text-muted";
  Accent = "accent"; Border = "border"; Danger = "danger"; DropTarget = "drop-target"
}

function Out-Json($obj) { Write-Output (ConvertTo-Json -InputObject $obj -Depth 10 -Compress) }
function Fail($msg) { Out-Json @{ ok = $false; error = $msg }; exit 1 }

function Read-Theme($file) {
  try {
    $t = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($file, $Utf8))
  } catch { return $null }
  if ($t -eq $null -or -not [string]$t.name -or $t.colors -eq $null) { return $null }
  return $t
}

function Theme-Files($dir) {
  if (-not (Test-Path -LiteralPath $dir)) { return @() }
  return @(Get-ChildItem -LiteralPath $dir -Filter *.json -File | Sort-Object Name)
}

# { name -> theme } for a directory
function Load-Themes($dir) {
  $map = [ordered]@{}
  foreach ($f in Theme-Files $dir) {
    $t = Read-Theme $f.FullName
    if ($t -ne $null -and -not $map.Contains([string]$t.name)) { $map[[string]$t.name] = $t }
  }
  return $map
}

function Find-Theme($map, $key) {
  foreach ($k in $map.Keys) { if ($k -eq $key) { return $map[$k] } }
  foreach ($k in $map.Keys) { if ([string]::Equals($k, $key, [StringComparison]::OrdinalIgnoreCase)) { return $map[$k] } }
  return $null
}

function Is-Color($v) {
  if ($v -match '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$') { return $true }
  if ($v -match '^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$') { return $true }
  return $false
}

function Safe-FileName($n) {
  $s = ($n -replace '[\\/:*?"<>|]', '-').Trim()
  if (-not $s) { Fail "theme name is empty" }
  return $s
}

if (-not (Test-Path -LiteralPath $ThemesDir)) { New-Item -ItemType Directory -Force -Path $ThemesDir | Out-Null }
$User = Load-Themes $ThemesDir
$Builtin = Load-Themes $RefDir

switch ($Command.ToLowerInvariant()) {
  "list" {
    $user = @()
    foreach ($f in Theme-Files $ThemesDir) {
      $t = Read-Theme $f.FullName
      if ($t -ne $null) { $user += [pscustomobject]@{ name = [string]$t.name; type = [string]$t.type; file = $f.FullName } }
    }
    Out-Json @{ ok = $true; themesDir = $ThemesDir; user = $user; builtin = @($Builtin.Keys) }
  }

  "show" {
    if (-not $Name) { Fail "specify -Name" }
    $t = Find-Theme $User $Name
    $source = "user"
    if ($t -eq $null) { $t = Find-Theme $Builtin $Name; $source = "builtin" }
    if ($t -eq $null) { Fail "no theme named '$Name'. run 'list' to see names" }
    Out-Json @{ ok = $true; source = $source; theme = $t }
  }

  "save" {
    if (-not $Name) { Fail "specify -Name" }
    $Name = $Name.Trim()
    if ((Find-Theme $Builtin $Name) -ne $null) { Fail "'$Name' is a builtin theme name. choose another name" }
    if ($Name.Length -gt 40) { Fail "theme name is too long (max 40)" }

    # base colors: -From theme, else the existing user theme of the same name
    $base = $null
    if ($From) {
      $base = Find-Theme $User $From
      if ($base -eq $null) { $base = Find-Theme $Builtin $From }
      if ($base -eq $null) { Fail "no theme named '$From' to use as a base. run 'list' to see names" }
    } else {
      $base = Find-Theme $User $Name
    }

    $colors = [ordered]@{}
    if ($base -ne $null) {
      foreach ($k in $Keys) {
        $v = $base.colors.PSObject.Properties[$k]
        if ($v -ne $null -and [string]$v.Value) { $colors[$k] = [string]$v.Value }
      }
    }
    $given = 0
    foreach ($p in $ParamMap.Keys) {
      $v = (Get-Variable -Name $p -ValueOnly)
      if ([string]$v) {
        $v = ([string]$v).Trim()
        if (-not (Is-Color $v)) { Fail "-$p '$v' is not a color. use #rrggbb or rgba(r, g, b, a)" }
        $colors[$ParamMap[$p]] = $v
        $given++
      }
    }
    $missing = @($Keys | Where-Object { -not $colors.Contains($_) })
    if ($missing.Count -gt 0) {
      Fail ("missing colors: " + ($missing -join ", ") + ". specify them, or use -From <theme> to inherit")
    }
    if ($base -ne $null -and $given -eq 0 -and -not $From) { Fail "nothing to change. specify at least one color (or -From)" }

    $type = if ($Type) { $Type.Trim().ToLowerInvariant() } elseif ($base -ne $null -and [string]$base.type) { [string]$base.type } else { "dark" }
    if ($type -ne "dark" -and $type -ne "light") { Fail "-Type must be dark or light" }

    $theme = [pscustomobject][ordered]@{ name = $Name; type = $type; colors = [pscustomobject]$colors }
    # reuse the existing file of a same-named theme, otherwise <name>.json
    $file = $null
    foreach ($f in Theme-Files $ThemesDir) {
      $t = Read-Theme $f.FullName
      if ($t -ne $null -and [string]$t.name -eq $Name) { $file = $f.FullName; break }
    }
    if (-not $file) { $file = Join-Path $ThemesDir ((Safe-FileName $Name) + ".json") }
    [IO.File]::WriteAllText($file, (ConvertTo-Json -InputObject $theme -Depth 5), $Utf8)
    $applied = $false
    if ($Apply) {
      [IO.File]::WriteAllText((Join-Path $ThemesDir ".apply"), $Name, $Utf8)
      $applied = $true
    }
    Out-Json @{ ok = $true; action = "saved"; file = $file; theme = $theme; applied = $applied }
  }

  "remove" {
    if (-not $Name) { Fail "specify -Name" }
    if ((Find-Theme $Builtin $Name) -ne $null -and (Find-Theme $User $Name) -eq $null) { Fail "'$Name' is a builtin theme and cannot be removed" }
    $removed = @()
    foreach ($f in Theme-Files $ThemesDir) {
      $t = Read-Theme $f.FullName
      if ($t -ne $null -and [string]::Equals([string]$t.name, $Name, [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $f.FullName -Force
        $removed += $f.FullName
      }
    }
    if ($removed.Count -eq 0) { Fail "no user theme named '$Name'. run 'list' to see names" }
    Out-Json @{ ok = $true; action = "removed"; files = $removed }
  }

  default { Fail "unknown command '$Command'. use list / show / save / remove" }
}
