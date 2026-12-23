; This hook file is included before the NSIS template defines MANUFACTURER.
VIAddVersionKey "CompanyName" "杨天羿 (YANG TIANYI)"

; Give Windows a new icon key on a brand change, even when the executable path
; is unchanged. Preserve the user's shortcut target, arguments and AppUserModelID.
!macro ZhixingRefreshIcon shortcut
  !insertmacro IsShortcutTarget "${shortcut}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $ShortcutTargetMatches
  ${If} $ShortcutTargetMatches = 1
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        Push "${shortcut}"
        ${IPersistFile::Load} $1 '(s, ${STGM_READWRITE}).r2'
        ${If} $2 = 0
          Push "$INSTDIR\Zhixing-Blue-050.ico"
          ${IShellLink::SetIconLocation} $0 '(s,0).r2'
          ${If} $2 = 0
            Push "${shortcut}"
            ${IPersistFile::Save} $1 '(s,1)'
            System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x5, ws, p 0)' "${shortcut}"
          ${EndIf}
        ${EndIf}
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro ZhixingRefreshIcon "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  !insertmacro ZhixingRefreshIcon "$DESKTOP\${PRODUCTNAME}.lnk"
!macroend
