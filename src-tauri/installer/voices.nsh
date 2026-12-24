; Made by scripts/kokoro.mjs from src/voices/index.js. Do not edit by hand.
!define LECTIO_VOICE_COUNT 28
!macro LECTIO_COLUMNS _m
  !insertmacro ${_m} 0 "American, female"
  !insertmacro ${_m} 1 "American, male"
  !insertmacro ${_m} 2 "British, female"
  !insertmacro ${_m} 3 "British, male"
!macroend
; Each voice: id, name, column, row, ticked by default
!macro LECTIO_VOICES _m
  !insertmacro ${_m} af_heart "Heart" 0 0 1
  !insertmacro ${_m} af_bella "Bella" 0 1 1
  !insertmacro ${_m} af_nicole "Nicole" 0 2 1
  !insertmacro ${_m} af_aoede "Aoede" 0 3 1
  !insertmacro ${_m} af_kore "Kore" 0 4 1
  !insertmacro ${_m} af_sarah "Sarah" 0 5 1
  !insertmacro ${_m} af_alloy "Alloy" 0 6 0
  !insertmacro ${_m} af_jessica "Jessica" 0 7 0
  !insertmacro ${_m} af_nova "Nova" 0 8 0
  !insertmacro ${_m} af_river "River" 0 9 0
  !insertmacro ${_m} af_sky "Sky" 0 10 0
  !insertmacro ${_m} am_michael "Michael" 1 0 1
  !insertmacro ${_m} am_fenrir "Fenrir" 1 1 1
  !insertmacro ${_m} am_puck "Puck" 1 2 1
  !insertmacro ${_m} am_adam "Adam" 1 3 0
  !insertmacro ${_m} am_echo "Echo" 1 4 0
  !insertmacro ${_m} am_eric "Eric" 1 5 0
  !insertmacro ${_m} am_liam "Liam" 1 6 0
  !insertmacro ${_m} am_onyx "Onyx" 1 7 0
  !insertmacro ${_m} am_santa "Santa" 1 8 0
  !insertmacro ${_m} bf_emma "Emma" 2 0 1
  !insertmacro ${_m} bf_isabella "Isabella" 2 1 1
  !insertmacro ${_m} bf_alice "Alice" 2 2 0
  !insertmacro ${_m} bf_lily "Lily" 2 3 0
  !insertmacro ${_m} bm_george "George" 3 0 1
  !insertmacro ${_m} bm_fable "Fable" 3 1 1
  !insertmacro ${_m} bm_daniel "Daniel" 3 2 0
  !insertmacro ${_m} bm_lewis "Lewis" 3 3 0
!macroend
