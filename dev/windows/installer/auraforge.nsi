; The EXE installer, for the current user, so it needs no administrator. Made by installers.py.
; An update deletes the old program files and never touches AuraForgeData. Only the uninstaller can
; delete that folder, and only when it's asked to.
Unicode true
!ifdef FAST
  SetCompress off
!else
  SetCompressor /SOLID lzma
!endif
!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include WordFunc.nsh
!include x64.nsh
!include nsDialogs.nsh
!include "${WORK}\program-files.nsh"

!define KEY "Software\AuraForge"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\AuraForge"
!define UNINSTALLER "Uninstall AuraForge.exe"
!define REPO "https://github.com/MaddyAurora/AuraForge"

Name "AuraForge"
OutFile "${OUT}"
RequestExecutionLevel user
ManifestDPIAware true
BrandingText "AuraForge ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "AuraForge"
VIAddVersionKey FileDescription "AuraForge installer"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright "GPL-3.0. Based on Vortex by Black Tree Gaming Ltd."

Var Updating
Var DeleteData
Var DataBox

!define MUI_ICON "${ROOT}\assets\images\auraforge.ico"
!define MUI_UNICON "${ROOT}\assets\images\auraforge.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${WORK}\sidebar.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "AuraForge ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "This installs AuraForge for your Windows account.$\r$\n$\r$\nIf AuraForge is already installed, its program files are replaced. Your settings, profiles, mods and backups are kept.$\r$\n$\r$\nClose AuraForge before you continue."
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_PRE SkipFolderWhenUpdating
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckFolder
!define MUI_DIRECTORYPAGE_TEXT_TOP "Your mods and settings are kept in this folder too. If you can, choose one on the drive your games are on, because mods can only be linked into a game from the same drive.$\r$\n$\r$\nDon't use Program Files. In a folder that has other files in it, AuraForge makes a folder of its own."
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\AuraForge.exe"
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Add a shortcut to the desktop"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopShortcut
!insertmacro MUI_PAGE_FINISH

UninstPage custom un.ChooseData un.ReadChoice
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Windows refuses to open a running program for writing.
!macro WaitUntilClosed
  ${Do}
    ${IfNot} ${FileExists} "$INSTDIR\AuraForge.exe"
      ${ExitDo}
    ${EndIf}
    ClearErrors
    FileOpen $R9 "$INSTDIR\AuraForge.exe" a
    ${IfNot} ${Errors}
      FileClose $R9
      ${ExitDo}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "AuraForge is still open. Close it, then choose Retry." /SD IDCANCEL IDRETRY +3
    SetErrorLevel 5
    Quit
  ${Loop}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "AuraForge needs 64-bit Windows 10 or 11." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  StrCpy $Updating 0
  ReadRegStr $0 HKCU "${KEY}" "InstallDir"
  ReadRegStr $1 HKCU "${KEY}" "InstalledBy"
  ${If} $0 != ""
  ${AndIf} ${FileExists} "$0\AuraForge.exe"
    ${If} $1 == "msi"
      MessageBox MB_ICONINFORMATION "AuraForge was installed with the MSI installer. Update it with the new MSI, or uninstall it first in Windows Settings > Apps. Uninstalling keeps your data unless you choose to delete it." /SD IDOK
      SetErrorLevel 3
      Quit
    ${ElseIf} $1 == "exe"
      StrCpy $Updating 1
      StrCpy $INSTDIR $0
      ReadRegStr $2 HKCU "${ARP}" "DisplayVersion"
      ${VersionCompare} "$2" "${VERSION}" $3
      ${If} $3 == 1
        MessageBox MB_YESNO|MB_ICONEXCLAMATION "AuraForge $2 is installed, which is newer than ${VERSION}. The older version may not be able to read your data. Install it anyway?" /SD IDNO IDYES +3
        SetErrorLevel 4
        Quit
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $INSTDIR == ""
    ; where it was before, if the data was kept there
    ${If} $0 != ""
    ${AndIf} ${FileExists} "$0\AuraForgeData\*.*"
      StrCpy $INSTDIR $0
    ${Else}
      StrCpy $INSTDIR "$LOCALAPPDATA\Programs\AuraForge"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function SkipFolderWhenUpdating
  ${If} $Updating == 1
    Abort
  ${EndIf}
FunctionEnd

; Leaves $R0 at "ok", or at what's wrong with the folder.
Function PrepareFolder
  StrCpy $R0 "ok"
  ${If} $Updating == 1
    Return
  ${EndIf}
  ${IfNot} ${FileExists} "$INSTDIR\AuraForge.exe"
  ${AndIfNot} ${FileExists} "$INSTDIR\AuraForgeData\*.*"
    ${DirState} "$INSTDIR" $R1
    ${If} $R1 == 1
      StrCpy $INSTDIR "$INSTDIR\AuraForge"
    ${EndIf}
  ${EndIf}
  StrLen $R2 "$PROGRAMFILES64"
  StrCpy $R3 "$INSTDIR" $R2
  ${If} $R3 == "$PROGRAMFILES64"
    StrCpy $R0 "Windows protects Program Files, and AuraForge keeps its data beside the program. Choose another folder."
    Return
  ${EndIf}
  ClearErrors
  CreateDirectory "$INSTDIR"
  FileOpen $R4 "$INSTDIR\.auraforge-write-test" w
  ${If} ${Errors}
    StrCpy $R0 "AuraForge can't write to this folder. Choose another one."
    Return
  ${EndIf}
  FileClose $R4
  Delete "$INSTDIR\.auraforge-write-test"
FunctionEnd

Function CheckFolder
  Call PrepareFolder
  ${If} $R0 != "ok"
    MessageBox MB_ICONEXCLAMATION "$R0"
    Abort
  ${EndIf}
FunctionEnd

Function DesktopShortcut
  CreateShortcut "$DESKTOP\AuraForge.lnk" "$INSTDIR\AuraForge.exe"
FunctionEnd

Section "AuraForge"
  ${If} ${Silent}
    Call PrepareFolder
    ${If} $R0 != "ok"
      SetErrorLevel 6
      Quit
    ${EndIf}
  ${EndIf}
  !insertmacro WaitUntilClosed

  ; The old version knows its own files. What's in the folder now also covers a portable copy.
  ${If} ${FileExists} "$INSTDIR\AuraForge.exe"
    DetailPrint "Removing the old program files. Your data stays."
    ${If} ${FileExists} "$INSTDIR\${UNINSTALLER}"
      ExecWait '"$INSTDIR\${UNINSTALLER}" /S /UPDATE _?=$INSTDIR'
    ${EndIf}
    !insertmacro DeleteProgramFiles
    Delete "$INSTDIR\READ ME.txt"
  ${EndIf}

  SetOutPath "$INSTDIR"
  ClearErrors
  File /r /x "AuraForgeData" /x "READ ME.txt" "${SOURCE}\*.*"
  File "/oname=resources\release-links.cjs" "${ROOT}\dev\windows\installer\release-links.cjs"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "Some files couldn't be written. Your data is safe. Run this installer again." /SD IDOK
    SetErrorLevel 7
    Quit
  ${EndIf}
  WriteUninstaller "$INSTDIR\${UNINSTALLER}"
  CreateShortcut "$SMPROGRAMS\AuraForge.lnk" "$INSTDIR\AuraForge.exe"

  WriteRegStr HKCU "${KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "InstalledBy" "exe"
  WriteRegStr HKCU "${ARP}" "DisplayName" "AuraForge"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\AuraForge.exe"
  WriteRegStr HKCU "${ARP}" "Publisher" "MaddyAurora"
  WriteRegStr HKCU "${ARP}" "URLInfoAbout" "${REPO}"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\${UNINSTALLER}"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\${UNINSTALLER}" /S'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
  WriteRegDWORD HKCU "${ARP}" "EstimatedSize" ${SIZE_KB}

  SetRegView 64
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
  SetRegView lastused
  ${If} $0 != 1
    MessageBox MB_YESNO|MB_ICONINFORMATION "AuraForge also needs Microsoft's Visual C++ Redistributable (x64), which isn't on this computer. Open Microsoft's download page?" /SD IDNO IDNO +2
    ExecShell open "https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist"
  ${EndIf}
SectionEnd

Function un.onInit
  StrCpy $DeleteData 0
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/DELETEDATA" $1
  ${IfNot} ${Errors}
    StrCpy $DeleteData 1
  ${EndIf}
FunctionEnd

Function un.ChooseData
  !insertmacro MUI_HEADER_TEXT "Uninstall AuraForge" "Choose what happens to your data."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 24u "AuraForge will be removed from:$\r$\n$INSTDIR"
  Pop $0
  ${NSD_CreateCheckbox} 0 34u 100% 12u "&Also delete my AuraForge data"
  Pop $DataBox
  ${NSD_CreateLabel} 12u 48u 95% 34u "This is the AuraForgeData folder: your settings, profiles, downloads, backups and the mods kept in it. It can't be undone. Leave this off to keep it for the next time you install AuraForge."
  Pop $0
  ${NSD_CreateLabel} 0 90u 100% 34u "Mods that are deployed stay in your games. To take them out, choose Cancel, open AuraForge and purge the mods of each game first."
  Pop $0
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:&Uninstall"
  nsDialogs::Show
FunctionEnd

Function un.ReadChoice
  ${NSD_GetState} $DataBox $0
  StrCpy $DeleteData 0
  ${If} $0 == ${BST_CHECKED}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Delete this folder and everything in it for good?$\r$\n$\r$\n$INSTDIR\AuraForgeData" IDYES +2
    Abort
    StrCpy $DeleteData 1
  ${EndIf}
FunctionEnd

Section "Uninstall"
  !insertmacro WaitUntilClosed
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  ${If} ${Errors}
    StrCpy $Updating 0
  ${Else}
    StrCpy $Updating 1
  ${EndIf}

  ${If} $Updating == 0
    System::Call 'kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
    nsExec::Exec '"$INSTDIR\AuraForge.exe" "$INSTDIR\resources\release-links.cjs"'
    Pop $0
  ${EndIf}
  SetOutPath "$TEMP"
  !insertmacro DeleteProgramFiles
  ${If} $Updating == 1
    Return
  ${EndIf}

  Delete "$INSTDIR\${UNINSTALLER}"
  Delete "$SMPROGRAMS\AuraForge.lnk"
  Delete "$DESKTOP\AuraForge.lnk"
  DeleteRegKey HKCU "${ARP}"
  DeleteRegValue HKCU "${KEY}" "InstalledBy"
  ${If} $DeleteData == 1
    ; rmdir deletes a link to a folder without following it
    nsExec::Exec '"$SYSDIR\cmd.exe" /s /c "rmdir /s /q "$INSTDIR\AuraForgeData""'
    Pop $0
    DeleteRegKey HKCU "${KEY}"
    ${If} ${FileExists} "$INSTDIR\AuraForgeData\*.*"
      MessageBox MB_ICONEXCLAMATION "Some of your data couldn't be deleted. What's left is in $INSTDIR\AuraForgeData." /SD IDOK
    ${EndIf}
  ${EndIf}
  RMDir "$INSTDIR"
SectionEnd
