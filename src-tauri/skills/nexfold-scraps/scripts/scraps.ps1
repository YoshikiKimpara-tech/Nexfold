# Nexfold scraps.json CLI, used by the "nexfold-scraps" Copilot skill.
# Windows PowerShell 5.1 compatible. ASCII only (PS 5.1 reads BOM-less scripts as ANSI).
# Output: one line of JSON. "ok": true on success, "ok": false + "error" on failure (exit 1).
[CmdletBinding()]
param(
  [Parameter(Position = 0)][string]$Command = "list",
  [string]$Id = "",
  [string]$Find = "",
  [string]$Text = "",
  [string[]]$Path = @(),
  [int]$Limit = 20,
  [switch]$All
)

$ErrorActionPreference = "Stop"
$Utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $Utf8
$DataFile = "{{SCRAPS_JSON}}"
$AttachDir = Join-Path (Split-Path -Parent $DataFile) "attachments"

function Out-Json($obj) { Write-Output (ConvertTo-Json -InputObject $obj -Depth 6 -Compress) }
# Written straight to stdout: Fail is also called inside functions whose output is being captured
# (e.g. $items = @(Load-Items)), where Write-Output would be swallowed by the assignment before exit.
function Fail($msg) { [Console]::Out.WriteLine((ConvertTo-Json -InputObject @{ ok = $false; error = $msg } -Compress)); exit 1 }
function NowIso() { [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'") }
function NewId() { [Guid]::NewGuid().ToString() }

# Text: literal "\n" becomes a newline, CRLF -> LF, trimmed.
function Clean-Text($t) { $t = [string]$t -replace '\\n', "`n"; ($t -replace "`r`n?", "`n").Trim() }

function Normalize-Item($s) {
  $id = [string]$s.id
  if (-not $id) { $id = NewId }
  $created = [string]$s.createdAt
  if (-not $created) { $created = NowIso }
  $images = @()
  if ($s.PSObject.Properties["images"]) { foreach ($i in @($s.images)) { if ([string]$i) { $images += [string]$i } } }
  $paths = @()
  if ($s.PSObject.Properties["paths"]) { foreach ($p in @($s.paths)) { if ([string]$p) { $paths += [string]$p } } }
  $text = Clean-Text $s.text
  if (-not $text -and $images.Count -eq 0 -and $paths.Count -eq 0) { return $null }
  return [pscustomobject][ordered]@{
    id = $id; createdAt = $created; text = $text; images = @($images); paths = @($paths); pinned = ($s.pinned -eq $true)
  }
}

function Load-Items() {
  if (-not (Test-Path -LiteralPath $DataFile)) { return @() }
  $raw = [IO.File]::ReadAllText($DataFile, $Utf8)
  if (-not $raw.Trim()) { return @() }
  try { $parsed = ConvertFrom-Json -InputObject $raw } catch { Fail "scraps.json is not valid JSON: $($_.Exception.Message)" }
  $list = @()
  foreach ($s in @($parsed)) {
    if ($s -eq $null) { continue }
    $n = Normalize-Item $s
    if ($n -ne $null) { $list += $n }
  }
  return $list
}

function Save-Items($items) {
  $dir = Split-Path -Parent $DataFile
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  # -InputObject @(...) keeps the array form even for 0 or 1 element
  $json = ConvertTo-Json -InputObject @($items) -Depth 6
  if ($items.Count -eq 0) { $json = "[]" }
  [IO.File]::WriteAllText($DataFile, $json, $Utf8)
}

# For output: images as absolute paths so the caller can open them
function Export-Item($s) {
  $imgs = @()
  foreach ($i in @($s.images)) { $imgs += (Join-Path $AttachDir $i) }
  return [pscustomobject][ordered]@{
    id = $s.id; createdAt = $s.createdAt; text = $s.text; images = @($imgs); paths = @($s.paths); pinned = $s.pinned
  }
}

function Find-Item($items, $Id) {
  if (-not $Id) { Fail "specify -Id <id or unique prefix>. run 'list' to see ids" }
  $m = @($items | Where-Object { $_.id -eq $Id })
  if ($m.Count -eq 0) { $m = @($items | Where-Object { $_.id.StartsWith($Id) }) }
  if ($m.Count -eq 1) { return $m[0] }
  if ($m.Count -gt 1) { Fail "id prefix '$Id' matches $($m.Count) items; use the full id" }
  Fail "no item with id '$Id'. run 'list' to see ids"
}

# Pinned first, then newest first
function Sort-Items($items) {
  return @($items | Sort-Object `
    @{ Expression = { if ($_.pinned) { 0 } else { 1 } } }, `
    @{ Expression = { $_.createdAt }; Descending = $true })
}

$items = @(Load-Items)

switch ($Command.ToLower()) {
  "list" {
    $shown = $items
    if ($Find) {
      $shown = @($items | Where-Object {
        $_.text.IndexOf($Find, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
        (@($_.paths) | Where-Object { $_.IndexOf($Find, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -gt 0 -or
        (@($_.images) | Where-Object { $_.IndexOf($Find, [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -gt 0
      })
    }
    $sorted = @(Sort-Items $shown)
    $total = $sorted.Count
    if (-not $All -and $Limit -gt 0 -and $sorted.Count -gt $Limit) { $sorted = @($sorted[0..($Limit - 1)]) }
    $out = @()
    foreach ($s in $sorted) { $out += (Export-Item $s) }
    Out-Json @{ ok = $true; total = $total; count = $out.Count; attachmentsDir = $AttachDir; items = $out }
  }
  "add" {
    $text = Clean-Text $Text
    # -File passes arguments literally, so several paths come as one string separated by ";"
    $paths = @()
    foreach ($raw in @($Path)) {
      foreach ($p in ([string]$raw -split ';')) { $p = $p.Trim(); if ($p) { $paths += $p } }
    }
    if (-not $text -and $paths.Count -eq 0) { Fail "-Text or -Path is required" }
    $s = [pscustomobject][ordered]@{
      id = (NewId); createdAt = (NowIso); text = $text; images = @(); paths = @($paths); pinned = $false
    }
    $items += $s
    Save-Items $items
    Out-Json @{ ok = $true; action = "added"; item = (Export-Item $s) }
  }
  "update" {
    $s = Find-Item $items $Id
    if (-not $PSBoundParameters.ContainsKey("Text")) { Fail "-Text is required for update" }
    $text = Clean-Text $Text
    if (-not $text -and $s.images.Count -eq 0 -and $s.paths.Count -eq 0) { Fail "text cannot be empty for an item without images or paths" }
    $s.text = $text
    Save-Items $items
    Out-Json @{ ok = $true; action = "updated"; item = (Export-Item $s) }
  }
  "pin" {
    $s = Find-Item $items $Id
    $s.pinned = $true
    Save-Items $items
    Out-Json @{ ok = $true; action = "pinned"; item = (Export-Item $s) }
  }
  "unpin" {
    $s = Find-Item $items $Id
    $s.pinned = $false
    Save-Items $items
    Out-Json @{ ok = $true; action = "unpinned"; item = (Export-Item $s) }
  }
  "remove" {
    $s = Find-Item $items $Id
    $items = @($items | Where-Object { $_.id -ne $s.id })
    Save-Items $items
    foreach ($i in @($s.images)) {
      $f = Join-Path $AttachDir $i
      if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
    }
    Out-Json @{ ok = $true; action = "removed"; item = (Export-Item $s); remaining = $items.Count }
  }
  default {
    Fail "unknown command '$Command'. commands: list [-Limit n] [-Find text] [-All] | add [-Text <text>] [-Path 'p1;p2'] | update -Id <id> -Text <text> | pin|unpin|remove -Id <id>"
  }
}
