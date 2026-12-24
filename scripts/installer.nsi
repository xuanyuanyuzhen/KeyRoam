Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
!ifndef APP_VERSION
  !define APP_VERSION "0.2.0"
!endif
Name "KeyRoam ${APP_VERSION}"
OutFile "..\release\${APP_VERSION}\KeyRoam-setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\KeyRoam\app"
InstallDirRegKey HKCU "Software\KeyRoam" "InstallDir"
!include "MUI2.nsh"
!define MUI_DIRECTORYPAGE_TEXT_TOP "默认安装到当前用户目录，密码库保存在 %LOCALAPPDATA%\KeyRoam，后续更新会自动继承本地数据；如需便携模式，可在程序目录旁放置 portable.flag。"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "KeyRoam"
  SetOutPath "$INSTDIR"
  File "..\release\${APP_VERSION}\desktop\KeyRoam.exe"
  File "..\release\${APP_VERSION}\desktop\KeyRoam-使用说明.md"
  File "..\release\${APP_VERSION}\desktop\KeyRoam-THIRD-PARTY.md"
  File "..\release\${APP_VERSION}\desktop\KeyRoam-LICENSES.txt"
  File "..\release\${APP_VERSION}\desktop\KeyRoam-DEPENDENCIES.json"
  File "..\release\${APP_VERSION}\desktop\LICENSE"
  WriteRegStr HKCU "Software\KeyRoam" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall-KeyRoam.exe"
SectionEnd

Section "Uninstall"
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeyRoam"
  StrCmp $0 '"$INSTDIR\KeyRoam.exe" --bookmark' 0 +2
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeyRoam"
  DeleteRegValue HKCU "Software\KeyRoam" "InstallDir"
  DeleteRegKey /ifempty HKCU "Software\KeyRoam"
  Delete "$INSTDIR\KeyRoam.exe"
  Delete "$INSTDIR\KeyRoam-使用说明.md"
  Delete "$INSTDIR\KeyRoam-THIRD-PARTY.md"
  Delete "$INSTDIR\KeyRoam-LICENSES.txt"
  Delete "$INSTDIR\KeyRoam-DEPENDENCIES.json"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\Uninstall-KeyRoam.exe"
  ; Nonrecursive: preserve vault, WebView2 data, and any user-created files.
  RMDir "$INSTDIR"
SectionEnd
