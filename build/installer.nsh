; PlanoraVoice - extra NSIS steps (included by electron-builder).
; After installing the app, make sure VB-CABLE is present: the script downloads
; the official pack from vb-audio.com and opens VB-Audio's own installer.
!macro customInstall
  DetailPrint "Verificando o VB-Cable (cabo de audio virtual)..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\windows\install-vbcable.ps1"'
  Pop $0
  DetailPrint "VB-Cable: codigo $0"
!macroend
