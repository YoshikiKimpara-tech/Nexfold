# CustomExplorer tasks.json CLI, used by the "custom-explorer-tasks" Copilot skill.
# Windows PowerShell 5.1 compatible. ASCII only (PS 5.1 reads BOM-less scripts as ANSI).
# Output: one line of JSON. "ok": true on success, "ok": false + "error" on failure (exit 1).
[CmdletBinding()]
param(
  [Parameter(Position = 0)][string]$Command = "list",
  [string]$Id = "",
  [string]$Find = "",
  [string]$Title = "",
  [string]$Label = "",
  [string]$Note = "",
  [string]$Due = "",
  [switch]$ClearDue,
  [switch]$ClearNote,
  [switch]$ClearLabel,
  [switch]$All
)

$ErrorActionPreference = "Stop"
$Utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $Utf8
$DataFile = "{{TASKS_JSON}}"

function Out-Json($obj) { Write-Output (ConvertTo-Json -InputObject $obj -Depth 6 -Compress) }
function Fail($msg) { Out-Json @{ ok = $false; error = $msg; today = (Today) }; exit 1 }
function Today() { (Get-Date).ToString("yyyy-MM-dd") }
function NowIso() { [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'") }
function NewId() { [Guid]::NewGuid().ToString() }

# Title: single line, collapsed whitespace. Note: literal "\n" becomes a newline, CRLF -> LF.
function Clean-Title($t) { $t = [string]$t -replace '\\n', ' '; ($t -replace '\s+', ' ').Trim() }
function Clean-Note($n) { $n = [string]$n -replace '\\n', "`n"; ($n -replace "`r`n?", "`n").Trim() }

# Optional alias shown instead of the title (e.g. a name for a URL-only task). Absent key = none.
function Set-Label($t, $label) {
  if ($t.PSObject.Properties["label"]) { $t.PSObject.Properties.Remove("label") }
  if ($label) { $t | Add-Member -NotePropertyName label -NotePropertyValue $label }
}
function Get-Label($t) { if ($t.PSObject.Properties["label"]) { return [string]$t.label } else { return "" } }

function Validate-Due($d) {
  $d = ([string]$d).Trim()
  if (-not $d) { return "" }
  if ($d -notmatch '^\d{4}-\d{2}-\d{2}$') { Fail "due must be YYYY-MM-DD (got '$d'). today is $(Today)" }
  try { [void][DateTime]::ParseExact($d, "yyyy-MM-dd", $null) } catch { Fail "due '$d' is not a real date" }
  return $d
}

function Normalize-Task($t) {
  $id = [string]$t.id
  if (-not $id) { $id = NewId }
  $created = [string]$t.createdAt
  if (-not $created) { $created = NowIso }
  $title = Clean-Title $t.title
  $note = Clean-Note $t.note
  # A newline inside an old title: first line stays the title, the rest goes to the note
  $nl = $title.IndexOf("`n")
  if ($nl -ge 0) {
    $rest = $title.Substring($nl + 1).Trim()
    $title = $title.Substring(0, $nl).Trim()
    if ($rest) { if ($note) { $note = "$rest`n$note" } else { $note = $rest } }
  }
  $obj = [pscustomobject][ordered]@{
    id = $id; title = $title; note = $note; due = [string]$t.due; done = ($t.done -eq $true); createdAt = $created
  }
  Set-Label $obj (Clean-Title (Get-Label $t))
  return $obj
}

function Load-Tasks() {
  if (-not (Test-Path -LiteralPath $DataFile)) { return @() }
  $text = [IO.File]::ReadAllText($DataFile, $Utf8)
  if (-not $text.Trim()) { return @() }
  try { $raw = ConvertFrom-Json -InputObject $text } catch { Fail "tasks.json is not valid JSON: $($_.Exception.Message)" }
  $list = @()
  foreach ($t in @($raw)) {
    if ($t -ne $null -and $t.PSObject.Properties["title"] -and [string]$t.title) { $list += Normalize-Task $t }
  }
  return $list
}

function Save-Tasks($tasks) {
  $dir = Split-Path -Parent $DataFile
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $json = ConvertTo-Json -InputObject @($tasks) -Depth 6
  [IO.File]::WriteAllText($DataFile, $json, $Utf8)
}

function Find-Task($tasks, $Id, $Find) {
  if ($Id) {
    $m = @($tasks | Where-Object { $_.id -eq $Id })
    if ($m.Count -eq 0) { $m = @($tasks | Where-Object { $_.id.StartsWith($Id) }) }
    if ($m.Count -eq 1) { return $m[0] }
    if ($m.Count -gt 1) { Fail "id prefix '$Id' matches $($m.Count) tasks; use the full id" }
    Fail "no task with id '$Id'. run 'list' to see ids"
  }
  if ($Find) {
    $m = @($tasks | Where-Object { $_.title -eq $Find -or (Get-Label $_) -eq $Find })
    if ($m.Count -eq 0) { $m = @($tasks | Where-Object { $_.title.IndexOf($Find, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or (Get-Label $_).IndexOf($Find, [StringComparison]::OrdinalIgnoreCase) -ge 0 }) }
    if ($m.Count -eq 1) { return $m[0] }
    if ($m.Count -gt 1) {
      $names = ($m | ForEach-Object { $_.id.Substring(0, 8) + " " + $_.title }) -join " | "
      Fail "'$Find' matches $($m.Count) tasks ($names). use -Id"
    }
    Fail "no task matching '$Find'. run 'list' to see tasks"
  }
  Fail "specify -Id <id or unique prefix> or -Find <title text>"
}

function Sort-Tasks($tasks) {
  return @($tasks | Sort-Object `
    @{ Expression = { if ($_.done) { 1 } else { 0 } } }, `
    @{ Expression = { if ($_.due) { $_.due } else { "9999-99-99" } } }, `
    @{ Expression = { $_.createdAt } })
}

$tasks = @(Load-Tasks)

switch ($Command.ToLower()) {
  "list" {
    $shown = if ($All) { $tasks } else { @($tasks | Where-Object { -not $_.done }) }
    # @(...) at the call site: a function returning a 1-element array gets unwrapped by PowerShell
    $sorted = @(Sort-Tasks $shown)
    Out-Json @{ ok = $true; today = (Today); count = $sorted.Count; tasks = $sorted }
  }
  "add" {
    $title = Clean-Title $Title
    if (-not $title) { Fail "-Title is required" }
    $t = [pscustomobject][ordered]@{
      id = (NewId); title = $title; note = (Clean-Note $Note); due = (Validate-Due $Due); done = $false; createdAt = (NowIso)
    }
    Set-Label $t (Clean-Title $Label)
    $tasks += $t
    Save-Tasks $tasks
    Out-Json @{ ok = $true; action = "added"; today = (Today); task = $t }
  }
  "done" {
    $t = Find-Task $tasks $Id $Find
    $t.done = $true
    Save-Tasks $tasks
    Out-Json @{ ok = $true; action = "done"; task = $t }
  }
  "undone" {
    $t = Find-Task $tasks $Id $Find
    $t.done = $false
    Save-Tasks $tasks
    Out-Json @{ ok = $true; action = "undone"; task = $t }
  }
  "remove" {
    $t = Find-Task $tasks $Id $Find
    $tasks = @($tasks | Where-Object { $_.id -ne $t.id })
    Save-Tasks $tasks
    Out-Json @{ ok = $true; action = "removed"; task = $t; remaining = $tasks.Count }
  }
  "update" {
    $t = Find-Task $tasks $Id $Find
    if ($PSBoundParameters.ContainsKey("Title")) {
      $nt = Clean-Title $Title
      if (-not $nt) { Fail "title cannot be empty" }
      $t.title = $nt
    }
    if ($PSBoundParameters.ContainsKey("Note")) { $t.note = Clean-Note $Note }
    if ($ClearNote) { $t.note = "" }
    if ($PSBoundParameters.ContainsKey("Label")) { Set-Label $t (Clean-Title $Label) }
    if ($ClearLabel) { Set-Label $t "" }
    if ($PSBoundParameters.ContainsKey("Due")) { $t.due = Validate-Due $Due }
    if ($ClearDue) { $t.due = "" }
    Save-Tasks $tasks
    Out-Json @{ ok = $true; action = "updated"; today = (Today); task = $t }
  }
  default {
    Fail "unknown command '$Command'. commands: list [-All] | add -Title <text> [-Label <alias>] [-Note <text>] [-Due YYYY-MM-DD] | done|undone|remove (-Id <id>|-Find <title>) | update (-Id|-Find) [-Title] [-Label] [-Note] [-Due] [-ClearDue] [-ClearNote] [-ClearLabel]"
  }
}
