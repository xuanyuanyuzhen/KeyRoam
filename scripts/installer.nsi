Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
Name "KeyRoam 0.1.0 Preview"
OutFile "..\release\0.1.0-preview\KeyRoam-setup-0.1.0-preview.exe"
InstallDir "$EXEDIR\KeyRoam"
!include "MUI2.nsh"
!define MUI_DIRECTORYPAGE_TEXT_TOP "请选择可写目录。密码库和 WebView2 数据保存在程序旁的 keyroam-data 中。默认使用安装器所在目录下的 KeyRoam 文件夹。"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Section "KeyRoam"
  SetOutPath "$INSTDIR"
  File "..\release\0.1.0-preview\desktop\KeyRoam.exe"
  File "..\release\0.1.0-preview\desktop\KeyRoam-使用说明.md"
  File "..\release\0.1.0-preview\desktop\KeyRoam-THIRD-PARTY.md"
  File "..\release\0.1.0-preview\desktop\KeyRoam-LICENSES.txt"
  File "..\release\0.1.0-preview\desktop\KeyRoam-DEPENDENCIES.json"
  WriteUninstaller "$INSTDIR\Uninstall-KeyRoam.exe"
SectionEnd

Section "Uninstall"
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeyRoam"
  StrCmp $0 '"$INSTDIR\KeyRoam.exe" --bookmark' 0 +2
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "KeyRoam"
  Delete "$INSTDIR\KeyRoam.exe"
  Delete "$INSTDIR\KeyRoam-使用说明.md"
  Delete "$INSTDIR\KeyRoam-THIRD-PARTY.md"
  Delete "$INSTDIR\KeyRoam-LICENSES.txt"
  Delete "$INSTDIR\KeyRoam-DEPENDENCIES.json"
  Delete "$INSTDIR\Uninstall-KeyRoam.exe"
  ; Nonrecursive: preserve vault, WebView2 data, and any user-created files.
  RMDir "$INSTDIR"
SectionEnd
