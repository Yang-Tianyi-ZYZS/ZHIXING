; This hook file is included before the NSIS template defines MANUFACTURER.
VIAddVersionKey "CompanyName" "杨天羿 (YANG TIANYI)"

; Tauri's WebView2 section still reads the installed version in skip mode.
; Leave the install directory untouched when the local runtime is missing.
!macro NSIS_HOOK_PREINSTALL
  ${If} $Webview2Version == ""
  ${OrIf} $Webview2Version == "0.0.0.0"
    StrCpy $0 "Install Microsoft Edge WebView2 Runtime offline before installing Zhixing."
    ${If} $LANGUAGE = ${LANG_SIMPCHINESE}
      StrCpy $0 "本机缺少 Microsoft Edge WebView2 运行时。请先离线安装该组件，再安装知行。"
    ${ElseIf} $LANGUAGE = ${LANG_JAPANESE}
      StrCpy $0 "先に Microsoft Edge WebView2 ランタイムをオフラインでインストールしてください。"
    ${EndIf}
    MessageBox MB_ICONSTOP|MB_OK "$0" /SD IDOK
    Abort "$0"
  ${EndIf}
!macroend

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
