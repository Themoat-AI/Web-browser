# Nova Browser installer for Windows. In PowerShell run:
#
#   irm https://raw.githubusercontent.com/Themoat-AI/Web-browser/claude/quirky-wozniak-89e3qq/install.ps1 | iex
#
# Downloads Nova into %USERPROFILE%\nova-browser (or $env:NOVA_DIR), installs what
# it needs, adds a `nova` command and a desktop shortcut. Run it again to update.

& {
  $Repo = 'https://github.com/Themoat-AI/Web-browser.git'
  $Branch = 'claude/quirky-wozniak-89e3qq'
  $Dir = if ($env:NOVA_DIR) { $env:NOVA_DIR } else { Join-Path $HOME 'nova-browser' }

  function Say($m) { Write-Host "==> $m" -ForegroundColor Magenta }
  function Fail($m) { Write-Host "Error: $m" -ForegroundColor Red }

  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'Git is missing. Install it from https://git-scm.com/download/win, then open a NEW PowerShell window and run this again.'; return }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is missing. Install the LTS version from https://nodejs.org, then open a NEW PowerShell window and run this again.'; return }
  $major = [int](node -p "process.versions.node.split('.')[0]")
  if ($major -lt 20) { Fail "Node.js $major is too old. Install version 20 or newer from https://nodejs.org"; return }

  if (Test-Path (Join-Path $Dir '.git')) {
    Say "Updating Nova in $Dir"
    git -C $Dir pull --ff-only --quiet
  } elseif (Test-Path $Dir) {
    Fail "$Dir already exists and is not a Nova install. Set `$env:NOVA_DIR to another folder."; return
  } else {
    Say "Downloading Nova into $Dir"
    git clone --quiet --depth 1 --branch $Branch $Repo $Dir
  }
  if ($LASTEXITCODE -ne 0) { Fail 'Download failed. Check your internet connection and try again.'; return }

  Say 'Installing (this downloads the browser engine, about 100 MB)'
  Push-Location $Dir
  npm.cmd install --no-audit --no-fund --no-update-notifier --loglevel=error
  $ok = $LASTEXITCODE -eq 0
  Pop-Location
  if (-not $ok) { Fail 'Install failed (see messages above).'; return }

  $Exe = Join-Path $Dir 'node_modules\electron\dist\electron.exe'

  Say "Adding the 'nova' command"
  @"
@echo off
if /i "%~1"=="update" ( powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/Themoat-AI/Web-browser/claude/quirky-wozniak-89e3qq/install.ps1 | iex" & goto :eof )
start "" "$Exe" "$Dir" %*
"@ | Set-Content -Encoding ASCII (Join-Path $Dir 'nova.cmd')
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not ($userPath -split ';' | Where-Object { $_ -eq $Dir })) {
    [Environment]::SetEnvironmentVariable('Path', ((@($userPath, $Dir) | Where-Object { $_ }) -join ';'), 'User')
  }

  Say 'Adding a desktop shortcut'
  $ws = New-Object -ComObject WScript.Shell
  foreach ($folder in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
    $lnk = $ws.CreateShortcut((Join-Path $folder 'Nova Browser.lnk'))
    $lnk.TargetPath = $Exe
    $lnk.Arguments = "`"$Dir`""
    $lnk.WorkingDirectory = $Dir
    $lnk.IconLocation = "$Exe,0"
    $lnk.Save()
  }

  Say 'Done! Double-click "Nova Browser" on your desktop, or type  nova  in a NEW terminal.'
  Say 'Update later with:  nova update'
  Start-Process $Exe -ArgumentList "`"$Dir`"" -WorkingDirectory $Dir
}
