# CustomExplorer temp-paths.json CLI, used by the "custom-explorer-temp-paths" Copilot skill.
# Windows PowerShell 5.1 compatible. ASCII only.
# File shape: { "groups": [ { id, name, entries: [ { id, value, createdAt, label?, note? } ], createdAt, collapsed? } ], ...other keys kept }
#   label = display alias (like a favorite's name), note = free text shown in a small popup (multi-line ok)
[CmdletBinding()]
param(
  [Parameter(Position = 0)][string]$Command = "list",
  [string]$Id = "",
  [string]$Find = "",
  [string]$Name = "",
  [string]$Group = "",
  [string]$Value = "",
  [string]$Label = "",
  [string]$Note = "",
  [switch]$ClearLabel,
  [switch]$ClearNote
)

$ErrorActionPreference = "Stop"
$Utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $Utf8
$DataFile = "{{TEMP_PATHS_JSON}}"

function Out-Json($obj) { Write-Output (ConvertTo-Json -InputObject $obj -Depth 10 -Compress) }
function Fail($msg) { Out-Json @{ ok = $false; error = $msg }; exit 1 }
function NowIso() { [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'") }
function NewId() { [Guid]::NewGuid().ToString() }
function IdOr($v) { $s = [string]$v; if ($s) { $s } else { NewId } }
function CreatedOr($v) { $s = [string]$v; if ($s) { $s } else { NowIso } }

function NormNote($v) { return ([string]$v).Replace("`r`n", "`n").Replace("`r", "`n").Trim() }

function New-Entry($value, $label, $note, $id, $createdAt) {
  $o = [ordered]@{ id = (IdOr $id); value = ([string]$value).Trim(); createdAt = (CreatedOr $createdAt) }
  $l = ([string]$label).Trim()
  if ($l) { $o.label = $l }
  $n = NormNote $note
  if ($n) { $o.note = $n }
  return [pscustomobject]$o
}

function Normalize-Group($g) {
  $entries = @()
  foreach ($e in @($g.entries)) {
    if ($e -ne $null -and [string]$e.value) {
      $entries += New-Entry $e.value $e.label $e.note $e.id $e.createdAt
    }
  }
  $o = [ordered]@{ id = (IdOr $g.id); name = ([string]$g.name).Trim(); entries = $entries; createdAt = (CreatedOr $g.createdAt) }
  if ($g.PSObject.Properties["collapsed"]) { $o.collapsed = ($g.collapsed -eq $true) }
  return [pscustomobject]$o
}

function New-Root() { return [pscustomobject]@{ groups = @() } }

function Load-Root() {
  if (-not (Test-Path -LiteralPath $DataFile)) { return New-Root }
  $text = [IO.File]::ReadAllText($DataFile, $Utf8)
  if (-not $text.Trim()) { return New-Root }
  try { $root = ConvertFrom-Json -InputObject $text } catch { Fail "temp-paths.json is not valid JSON: $($_.Exception.Message)" }
  if ($root -eq $null -or $root -is [array] -or $root -isnot [pscustomobject]) { $root = New-Root }
  if (-not $root.PSObject.Properties["groups"]) { $root | Add-Member -NotePropertyName groups -NotePropertyValue @() }
  $groups = @()
  foreach ($g in @($root.groups)) { if ($g -ne $null -and [string]$g.name) { $groups += Normalize-Group $g } }
  $root.groups = $groups
  return $root
}

function Save-Root($root) {
  $dir = Split-Path -Parent $DataFile
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $root.groups = @($root.groups)
  $json = ConvertTo-Json -InputObject $root -Depth 10
  [IO.File]::WriteAllText($DataFile, $json, $Utf8)
}

# Group lookup: exact id, id prefix, exact name (case-insensitive), then unique name substring
function Find-Group($groups, $key) {
  if (-not $key) { return $null }
  $m = @($groups | Where-Object { $_.id -eq $key })
  if ($m.Count -eq 0) { $m = @($groups | Where-Object { $_.name -eq $key }) }
  if ($m.Count -eq 0) { $m = @($groups | Where-Object { $_.id.StartsWith($key) }) }
  if ($m.Count -eq 0) { $m = @($groups | Where-Object { $_.name.IndexOf($key, [StringComparison]::OrdinalIgnoreCase) -ge 0 }) }
  if ($m.Count -eq 1) { return $m[0] }
  if ($m.Count -gt 1) {
    $names = ($m | ForEach-Object { $_.id.Substring(0, 8) + " " + $_.name }) -join " | "
    Fail "'$key' matches $($m.Count) groups ($names). use -Id"
  }
  return $null
}

function Require-Group($groups, $Id, $Find) {
  $key = if ($Id) { $Id } else { $Find }
  if (-not $key) { Fail "specify -Id <group id> or -Find <group name>" }
  $g = Find-Group $groups $key
  if ($g -eq $null) { Fail "no group matching '$key'. run 'list' to see groups" }
  return $g
}

# Entry lookup: exact id, id prefix, then (-Find) substring of value or label. Must match exactly one
function Require-Entry($groups, $Id, $Find) {
  $key = if ($Id) { $Id } else { $Find }
  if (-not $key) { Fail "specify -Id <entry id or prefix> or -Find <path/url/alias text>" }
  $hits = @()
  foreach ($g in $groups) {
    foreach ($e in @($g.entries)) {
      $label = [string]$e.label
      $byText = $Find -and ($e.value.IndexOf($key, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or ($label -and $label.IndexOf($key, [StringComparison]::OrdinalIgnoreCase) -ge 0))
      if ($e.id -eq $key -or $e.id.StartsWith($key) -or $byText) {
        $hits += [pscustomobject]@{ group = $g; entry = $e }
      }
    }
  }
  if ($hits.Count -eq 0) { Fail "no entry matching '$key'. run 'list' to see entries" }
  if ($hits.Count -gt 1) {
    $names = ($hits | ForEach-Object { $_.entry.id.Substring(0, 8) + " " + $_.entry.value }) -join " | "
    Fail "'$key' matches $($hits.Count) entries ($names). use -Id"
  }
  return $hits[0]
}

function Group-View($g) {
  $o = [ordered]@{ id = $g.id; name = $g.name; count = @($g.entries).Count; entries = @($g.entries) }
  if ($g.PSObject.Properties["collapsed"]) { $o.collapsed = $g.collapsed }
  return [pscustomobject]$o
}

$root = Load-Root
$groups = @($root.groups)

switch ($Command.ToLower()) {
  "list" {
    Out-Json @{ ok = $true; count = $groups.Count; groups = @($groups | ForEach-Object { Group-View $_ }) }
  }
  "add-group" {
    $n = ([string]$Name).Trim()
    if (-not $n) { Fail "-Name is required" }
    $existing = @($groups | Where-Object { $_.name -eq $n })
    if ($existing.Count -gt 0) { Out-Json @{ ok = $true; action = "exists"; group = (Group-View $existing[0]) }; break }
    $g = [pscustomobject][ordered]@{ id = (NewId); name = $n; entries = @(); createdAt = (NowIso); collapsed = $true }
    $root.groups = @($g) + $groups
    Save-Root $root
    Out-Json @{ ok = $true; action = "group-added"; group = (Group-View $g) }
  }
  "rename-group" {
    $g = Require-Group $groups $Id $Find
    $n = ([string]$Name).Trim()
    if (-not $n) { Fail "-Name <new name> is required" }
    $g.name = $n
    Save-Root $root
    Out-Json @{ ok = $true; action = "group-renamed"; group = (Group-View $g) }
  }
  "remove-group" {
    $g = Require-Group $groups $Id $Find
    $root.groups = @($groups | Where-Object { $_.id -ne $g.id })
    Save-Root $root
    Out-Json @{ ok = $true; action = "group-removed"; group = (Group-View $g) }
  }
  "add" {
    $v = ([string]$Value).Trim().Trim('"')
    if (-not $v) { Fail "-Value <full path or URL> is required" }
    $isUrl = $v -match '^https?://'
    $isPath = $v -match '^[A-Za-z]:[\\/]' -or $v -match '^\\\\'
    if (-not ($isUrl -or $isPath)) { Fail "value must be a full path (C:\... or \\server\...) or an http(s) URL (got '$v'). ask the user for the full path" }
    $key = ([string]$Group).Trim()
    if (-not $key) { Fail "-Group <group name or id> is required" }
    $g = Find-Group $groups $key
    $created = $false
    if ($g -eq $null) {
      $g = [pscustomobject][ordered]@{ id = (NewId); name = $key; entries = @(); createdAt = (NowIso); collapsed = $true }
      $root.groups = @($g) + $groups
      $created = $true
    }
    $dup = @(@($g.entries) | Where-Object { $_.value -eq $v })
    if ($dup.Count -gt 0) {
      # already there: only fill in label/note if given, so re-adding never loses data
      $d = $dup[0]
      $changed = $false
      if (([string]$Label).Trim()) { $d | Add-Member -NotePropertyName label -NotePropertyValue ([string]$Label).Trim() -Force; $changed = $true }
      if ((NormNote $Note)) { $d | Add-Member -NotePropertyName note -NotePropertyValue (NormNote $Note) -Force; $changed = $true }
      if ($changed) { Save-Root $root }
      Out-Json @{ ok = $true; action = "exists"; updated = $changed; group = $g.name; entry = $d }
      break
    }
    $e = New-Entry $v $Label $Note "" ""
    $g.entries = @($g.entries) + $e
    Save-Root $root
    Out-Json @{ ok = $true; action = "added"; groupCreated = $created; group = $g.name; entry = $e }
  }
  "set" {
    # change alias (-Label / -ClearLabel), note (-Note / -ClearNote) or the path itself (-Value) of one entry
    $h = Require-Entry $groups $Id $Find
    $e = $h.entry
    $changes = @()
    $v = ([string]$Value).Trim().Trim('"')
    if ($v) {
      if (-not ($v -match '^https?://' -or $v -match '^[A-Za-z]:[\\/]' -or $v -match '^\\\\')) { Fail "-Value must be a full path or an http(s) URL (got '$v')" }
      $e.value = $v; $changes += "value"
    }
    $l = ([string]$Label).Trim()
    if ($l) { $e | Add-Member -NotePropertyName label -NotePropertyValue $l -Force; $changes += "label" }
    elseif ($ClearLabel) { $e.PSObject.Properties.Remove("label"); $changes += "label" }
    $n = NormNote $Note
    if ($n) { $e | Add-Member -NotePropertyName note -NotePropertyValue $n -Force; $changes += "note" }
    elseif ($ClearNote) { $e.PSObject.Properties.Remove("note"); $changes += "note" }
    if ($changes.Count -eq 0) { Fail "nothing to change. give -Label <alias>, -Note <text>, -Value <path or URL>, -ClearLabel or -ClearNote" }
    Save-Root $root
    Out-Json @{ ok = $true; action = "updated"; changed = $changes; group = $h.group.name; entry = $e }
  }
  "remove" {
    $h = Require-Entry $groups $Id $Find
    $h.group.entries = @(@($h.group.entries) | Where-Object { $_.id -ne $h.entry.id })
    Save-Root $root
    Out-Json @{ ok = $true; action = "removed"; group = $h.group.name; entry = $h.entry }
  }
  default {
    Fail "unknown command '$Command'. commands: list | add-group -Name <name> | rename-group (-Id|-Find) -Name <new> | remove-group (-Id|-Find) | add -Group <name or id> -Value <full path or URL> [-Label <alias>] [-Note <text>] | set (-Id <entry id>|-Find <text>) [-Label <alias>|-ClearLabel] [-Note <text>|-ClearNote] [-Value <path or URL>] | remove (-Id <entry id>|-Find <text>)"
  }
}
