# Nova Browser installer for Windows. Nothing else needs to be installed first.
# In PowerShell run:
#
#   irm https://raw.githubusercontent.com/Themoat-AI/Web-browser/claude/quirky-wozniak-89e3qq/install.ps1 | iex
#
# Puts Nova in %USERPROFILE%\nova-browser (or $env:NOVA_DIR), adds a `nova` command
# and desktop / Start menu shortcuts. Run it again (or `nova update`) to update.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is very slow with the progress bar on
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $OwnerRepo = 'Themoat-AI/Web-browser'
  $Branch = 'claude/quirky-wozniak-89e3qq'
  $Dir = if ($env:NOVA_DIR) { $env:NOVA_DIR } else { Join-Path $HOME 'nova-browser' }
  $Arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }

  function Say($m) { Write-Host "==> $m" -ForegroundColor Magenta }

  try {
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    $Tmp = Join-Path ([IO.Path]::GetTempPath()) ("nova-" + [guid]::NewGuid())
    New-Item -ItemType Directory -Path $Tmp | Out-Null

    # 1. Nova itself (source files only, a few hundred KB)
    Say 'Downloading Nova'
    Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$OwnerRepo/zip/refs/heads/$Branch" -OutFile "$Tmp\nova.zip"
    Expand-Archive "$Tmp\nova.zip" "$Tmp\src" -Force
    $Src = Get-ChildItem "$Tmp\src" -Directory | Select-Object -First 1
    if (-not (Test-Path "$($Src.FullName)\src\main.js")) { throw 'The download looks incomplete. Try again.' }
    $App = Join-Path $Dir 'app'
    if (Test-Path $App) { Remove-Item $App -Recurse -Force }
    New-Item -ItemType Directory -Path "$App\build" | Out-Null
    Copy-Item "$($Src.FullName)\src" $App -Recurse
    Copy-Item "$($Src.FullName)\package.json" $App
    Copy-Item "$($Src.FullName)\build\icon.png" "$App\build" -ErrorAction SilentlyContinue

    # 2. The browser engine (Electron), the exact version Nova is built and tested with
    $Ver = (Get-Content "$($Src.FullName)\package-lock.json" -Raw | ConvertFrom-Json).packages.'node_modules/electron'.version
    if (-not $Ver) { throw 'Could not work out the engine version.' }
    $Engine = Join-Path $Dir 'engine'
    $Exe = Join-Path $Engine 'electron.exe'
    $Stamp = "$Ver-win32-$Arch"
    if (-not (Test-Path $Exe) -or ((Get-Content "$Engine\VERSION" -ErrorAction SilentlyContinue) -ne $Stamp)) {
      Say 'Downloading the browser engine (about 110 MB, one time only)'
      Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force
      Invoke-WebRequest -UseBasicParsing "https://github.com/electron/electron/releases/download/v$Ver/electron-v$Ver-win32-$Arch.zip" -OutFile "$Tmp\engine.zip"
      if (Test-Path $Engine) { Remove-Item $Engine -Recurse -Force }
      Expand-Archive "$Tmp\engine.zip" $Engine -Force
      Set-Content "$Engine\VERSION" $Stamp
    } else {
      Say 'Browser engine is up to date'
    }

    # 3. The `nova` command and shortcuts
    Say "Adding the 'nova' command and shortcuts"
    @"
@echo off
if /i "%~1"=="update" ( powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/$OwnerRepo/$Branch/install.ps1 | iex" & goto :eof )
set NOVA_NO_UPDATE=1
start "" "$Exe" "$App" %*
"@ | Set-Content -Encoding ASCII (Join-Path $Dir 'nova.cmd')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not (($userPath -split ';') -contains $Dir)) {
      [Environment]::SetEnvironmentVariable('Path', ((@($userPath, $Dir) | Where-Object { $_ }) -join ';'), 'User')
    }
    $ws = New-Object -ComObject WScript.Shell
    foreach ($folder in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
      $lnk = $ws.CreateShortcut((Join-Path $folder 'Nova Browser.lnk'))
      $lnk.TargetPath = $Exe
      $lnk.Arguments = "`"$App`""
      $lnk.WorkingDirectory = $Dir
      $lnk.IconLocation = "$Exe,0"
      $lnk.Save()
    }

    Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue
    Say 'Done! Starting Nova...'
    $env:NOVA_NO_UPDATE = '1'
    Start-Process $Exe -ArgumentList "`"$App`"" -WorkingDirectory $Dir
    Say 'Next time, double-click "Nova Browser" on your desktop, or type  nova  in a new terminal.'
    Say 'To update later, type:  nova update'
  } catch {
    Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Check your internet connection and run the command again.' -ForegroundColor Red
  }
}
