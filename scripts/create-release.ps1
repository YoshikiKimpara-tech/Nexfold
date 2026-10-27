# GitLab Release を Releases API + CI_JOB_TOKEN で作成する (release ジョブから実行)。
# 共有ランナー(無料枠)を使わずセルフホストランナーだけで完結させるための自前実装。
# 注意: このファイルは UTF-8 BOM 付きで保存すること (PS 5.1 が BOM なしを ANSI 解釈し、
#       日本語文字列の直後の閉じクォートを飲み込んでパースエラーになる)
$ErrorActionPreference = "Stop"

$links = @(
  @{ name = $env:INSTALLER_NAME
     url  = "$env:CI_PROJECT_URL/-/jobs/$env:BUILD_JOB_ID/artifacts/raw/src-tauri/target/release/bundle/nsis/$env:INSTALLER_NAME" }
  # inline=false でブラウザ表示ではなくダウンロードにする
  @{ name = "default-folder-app-enable.cmd (既定フォルダーアプリの手動登録)"
     url  = "$env:CI_PROJECT_URL/-/raw/$env:CI_COMMIT_TAG/scripts/default-folder-app-enable.cmd?inline=false" }
  @{ name = "default-folder-app-disable.cmd (登録の解除)"
     url  = "$env:CI_PROJECT_URL/-/raw/$env:CI_COMMIT_TAG/scripts/default-folder-app-disable.cmd?inline=false" }
)
$body = @{
  tag_name    = $env:CI_COMMIT_TAG
  name        = "CustomExplorer $env:CI_COMMIT_TAG"
  description = "Windowsインストーラ (NSIS) は Assets のリンクからダウンロードできます。"
  assets      = @{ links = $links }
} | ConvertTo-Json -Depth 5

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try {
  $res = Invoke-RestMethod -Method Post `
    -Uri "$env:CI_API_V4_URL/projects/$env:CI_PROJECT_ID/releases" `
    -Headers @{ "JOB-TOKEN" = $env:CI_JOB_TOKEN } `
    -ContentType "application/json; charset=utf-8" `
    -Body ([Text.Encoding]::UTF8.GetBytes($body))
  Write-Output "Release created: $($res.name)"
  exit 0
} catch {
  $status = $null; $respBody = ""
  if ($_.Exception.Response) {
    $status = [int]$_.Exception.Response.StatusCode
    try {
      $sr = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
      $respBody = $sr.ReadToEnd()
    } catch {}
  }
  if ($status -eq 409) { Write-Output "Release already exists: skip"; exit 0 }
  $msg = "status=$status`n$($_.Exception.Message)`n$respBody"
  Write-Output $msg
  # ジョブログが見られない環境向けにローカルにも残す
  try { $msg | Out-File -FilePath "$env:USERPROFILE\gitlab-runner\release-error.log" -Encoding utf8 } catch {}
  exit 1
}
