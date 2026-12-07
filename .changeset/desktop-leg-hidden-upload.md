---
'@happyvertical/smrt-desktop': patch
---

Fix the signed-release leg upload skipping the hidden `.desktop-leg` directory by setting `include-hidden-files: true` in `desktop-consumer-build.yml` and `desktop-release.yml` (#6057).
