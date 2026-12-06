# Table War XR — MVP Release Verification (`P5-T4`)

> **Status:** Pending `P5-T2` and `P5-T3` completion.
> **Production URL:** https://table-war-xr.pardev.net/

## 1. Local & CI Gate Evidence

- [ ] `make checkall` exits 0 on release commit
- [ ] `make checkall-ci` exits 0 on release commit (zero Gitleaks findings)
- [ ] `make model-check` exits 0 (all GLBs and KTX2 RGBA8 pixel checks pass)
- [ ] `make promote-check` exits 0 (all promoted assets in `public/assets/manifest.json` verified)
- [ ] `make xr-emu` exits 0 on local Metal GPU (`p0-smoke`, `p1-arena-and-hands`, `p2-mvp-loop`, `p5-load-test-smoke`, `p4-visual-and-audio`, `p6-expansion`)
- [ ] GitHub Actions CI + GitHub Pages deploy green on release commit

## 2. Live HTTPS & PWA Manifest Smoke (`https://table-war-xr.pardev.net/`)

- [ ] Live HTTPS render (`HTTP 200`, enforced HTTPS, zero console/page/HTTP errors)
- [ ] Valid `manifest.webmanifest`, `sw.js`, and `version.json` matching release build ID
- [ ] All promoted assets and local `basis/basis_transcoder.{js,wasm}` served from same origin (zero CDN fetches)

## 3. Quest 3 Library Offline Relaunch (Wi-Fi OFF)

- [ ] Install via Quest Browser **… → Add shortcut to Library**
- [ ] Turn **Quest 3 Wi-Fi OFF** completely
- [ ] Relaunch from Quest Library shortcut
- [ ] Verify full offline boot, MR/VR XR entry, SDF label fonts, promoted GLBs/KTX2 textures, and spatial audio

## 4. Live Build A -> B Update Flow

- [ ] Launch page detects new `version.json` and auto-reloads cleanly when online
- [ ] Active XR session displays HUD `Update: Reload` control, exits XR cleanly, flushes IndexedDB, and loads Build B

## 5. Release Record

- **Release commit SHA:** _(pending)_
- **GitHub Actions run ID:** _(pending)_
- **Build ID (`version.json`):** _(pending)_
- **Verified by:** _(pending)_
