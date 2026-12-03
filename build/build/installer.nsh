; ZOVEX installer customisations (Hebrew).
; An existing installation is detected and offered an in-place update; the
; user's settings, favourites and history live in %APPDATA% and are untouched.

!macro customInit
  Push $R0
  ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${If} $R0 == ""
    ReadRegStr $R0 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  ${EndIf}
  ${If} $R0 != ""
    ${IfNot} ${Silent}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_RIGHT|MB_RTLREADING "ZOVEX כבר מותקנת במחשב הזה.$\r$\nלעדכן אותה לגרסה החדשה?$\r$\n$\r$\nההגדרות, המועדפים וההיסטוריה שלך יישמרו." IDYES zvContinue
      Quit
      zvContinue:
    ${EndIf}
  ${EndIf}
  Pop $R0
!macroend

; Always install for the current user: no "who should this be installed for"
; page. An existing per-user installation is simply upgraded in place.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
