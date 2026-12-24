; Lectio's additions to Tauri's installer: the "Choose voices" page and installing the voices
; chosen there into $INSTDIR\kokoro\voices (the model itself is a normal bundle resource).
; The voice list (voices.nsh) is written by scripts/kokoro.mjs from src/voices/index.js.
; The page is placed by installer.nsi (a copy of Tauri's template) after the folder page.

!include nsDialogs.nsh
!include LogicLib.nsh

!define LECTIO_DIR "${__FILEDIR__}"
!include "${LECTIO_DIR}\voices.nsh"

!macro LECTIO_VAR id name col row def
  Var Voice_${id}
  Var VoiceBox_${id}
!macroend
!insertmacro LECTIO_VOICES LECTIO_VAR
Var LectioVoicesReady
Var LectioVoicesHadAny

; What starts ticked: on a first install the recommended voices; on a reinstall or an update,
; the voices that are installed now (so an update keeps your choice).
!macro LECTIO_DEFAULT id name col row def
  ${If} $LectioVoicesHadAny == 1
    ${If} ${FileExists} "$INSTDIR\kokoro\voices\${id}.bin"
      StrCpy $Voice_${id} 1
    ${Else}
      StrCpy $Voice_${id} 0
    ${EndIf}
  ${Else}
    StrCpy $Voice_${id} ${def}
  ${EndIf}
!macroend

Function LectioVoiceDefaults
  ${If} $LectioVoicesReady == 1
    Return
  ${EndIf}
  StrCpy $LectioVoicesReady 1
  StrCpy $LectioVoicesHadAny 0
  ${If} ${FileExists} "$INSTDIR\kokoro\voices\*.bin"
    StrCpy $LectioVoicesHadAny 1
  ${EndIf}
  !insertmacro LECTIO_VOICES LECTIO_DEFAULT
FunctionEnd

; Four columns of voices, each a checkbox with a play button for its sample.
!define LECTIO_COL_WIDTH 75
!define LECTIO_ROW_HEIGHT 11

!macro LECTIO_HEADER col label
  IntOp $1 ${col} * ${LECTIO_COL_WIDTH}
  ${NSD_CreateLabel} $1u 0u 72u 10u "${label}"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $LectioBold 1
!macroend

!macro LECTIO_BOX id name col row def
  IntOp $1 ${col} * ${LECTIO_COL_WIDTH}
  IntOp $2 ${row} * ${LECTIO_ROW_HEIGHT}
  IntOp $2 $2 + 13
  ${NSD_CreateCheckbox} $1u $2u 52u 10u "${name}"
  Pop $VoiceBox_${id}
  ${If} $Voice_${id} == 1
    ${NSD_Check} $VoiceBox_${id}
  ${EndIf}
  IntOp $1 $1 + 53
  ${NSD_CreateButton} $1u $2u 15u 10u "▶"
  Pop $0
  nsDialogs::SetUserData $0 "${id}"
  ${NSD_OnClick} $0 LectioPlaySample
!macroend

!macro LECTIO_READ id name col row def
  ${NSD_GetState} $VoiceBox_${id} $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Voice_${id} 1
  ${Else}
    StrCpy $Voice_${id} 0
  ${EndIf}
!macroend

Var LectioBold

!macro LECTIO_VOICES_PAGE
  Function LectioVoicesPage
    Call LectioVoiceDefaults
    ${If} $PassiveMode = 1
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Choose voices" "Lectio can read your books aloud. Play a sample, then select the voices to install. You can add or remove voices later in Settings."
    InitPluginsDir
    SetOutPath "$PLUGINSDIR\voices"
    File "${LECTIO_DIR}\..\..\public\voices\samples\*.wav"
    SetOutPath "$PLUGINSDIR"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    CreateFont $LectioBold "$(^Font)" "$(^FontSize)" 700
    !insertmacro LECTIO_COLUMNS LECTIO_HEADER
    !insertmacro LECTIO_VOICES LECTIO_BOX
    nsDialogs::Show
  FunctionEnd

  Function LectioPlaySample
    Pop $0
    nsDialogs::GetUserData $0
    Pop $0
    ; SND_FILENAME | SND_NODEFAULT | SND_ASYNC: plays in the background, a new one replaces it.
    System::Call 'winmm::PlaySoundW(w "$PLUGINSDIR\voices\$0.wav", p 0, i 0x20003)'
  FunctionEnd

  Function LectioVoicesLeave
    !insertmacro LECTIO_VOICES LECTIO_READ
    System::Call 'winmm::PlaySoundW(p 0, p 0, i 0)'
  FunctionEnd

  Page custom LectioVoicesPage LectioVoicesLeave
!macroend

!macro LECTIO_INSTALL id name col row def
  ${If} $Voice_${id} == 1
    File "/oname=$INSTDIR\kokoro\voices\${id}.bin" "${LECTIO_DIR}\..\kokoro\voices\${id}.bin"
  ${Else}
    Delete "$INSTDIR\kokoro\voices\${id}.bin"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Call LectioVoiceDefaults
  CreateDirectory "$INSTDIR\kokoro\voices"
  !insertmacro LECTIO_VOICES LECTIO_INSTALL
!macroend

; Uninstalling removes the installed voices too (voices downloaded later live in the app's
; data folder, which the uninstaller offers to delete). An update keeps them.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    RMDir /r "$INSTDIR\kokoro\voices"
  ${EndIf}
!macroend
