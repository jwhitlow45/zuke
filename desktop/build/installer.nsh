; Zuke goes on in the taskbar without a window, and its database keeps files of
; the app open. So the installer and the uninstaller ask it to quit, and wait
; until the database has stopped. Then they end whatever is left in the folder,
; which the database recovers from. This takes the place of electron-builder's
; own check, which only looks for the window's program.
!macro customCheckAppRunning
  Push $R8
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    DetailPrint "Asking Zuke to quit."
    nsExec::Exec /TIMEOUT=60000 `"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit`
    Pop $R8
    System::Call 'Kernel32::SetEnvironmentVariable(t "ZUKE_FOLDER", t "$INSTDIR\")i'
    nsExec::Exec /TIMEOUT=60000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$left = { Get-CimInstance Win32_Process | Where-Object { @('Zuke.exe','postgres.exe','pg_ctl.exe','yt-dlp.exe','ffmpeg.exe') -contains $$_.Name -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:ZUKE_FOLDER, [StringComparison]::OrdinalIgnoreCase) } }; for ($$i = 0; $$i -lt 20 -and (& $$left); $$i++) { Start-Sleep 1 }; & $$left | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 1"`
    Pop $R8
  ${EndIf}
  Pop $R8
!macroend
