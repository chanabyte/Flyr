# Flyr roadmap

Status as of 2026-12-27. Phase 1 is merged into main. The core works: photo → cleanup → OCR → Gemini → review → Google Calendar.

## Phase 0: Verify on a real phone (needs you)
- [ ] Google sign-in end to end: server on 3001 + ngrok + Expo Go → scan → sign in → event appears
- [x] Commit outstanding changes

## Phase 1: Parallel work (done, merged into main)

| Track | Goal | Status |
|---|---|---|
| A. APK build | Installable Android APK via EAS Build | Done |
| B. Deploy-ready server | Run on Render/Railway/Fly without the laptop | Done |
| C. Conflict check | Warn on the review screen when the event overlaps existing events | Done |
| D. Scan history | List of past scans/added events on the phone | Done |
| E. Tests | Automated tests with no real Gemini/Google calls | Done |

## Phase 2: Ship (needs your accounts)
- [ ] `eas login` + `eas build -p android --profile preview` → install APK
- [ ] Deploy server (Render), set env vars, add the new redirect URI in Google Cloud
- [ ] Rebuild APK pointing at the hosted server

## Phase 3: Later
- Multiple events per flyer (touches Gemini schema, server and both screens, so it goes after Phase 1)
- Pick which calendar to save to
- Google OAuth verification (removes the 7-day sign-in expiry and the 100 test-user cap)
- Paid Gemini tier if usage passes 20 scans/day
