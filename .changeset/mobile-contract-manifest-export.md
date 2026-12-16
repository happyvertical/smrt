---
'@happyvertical/smrt-mobile-contract': patch
---

Export `./manifest` and `./manifest.json` (`dist/manifest.json`) so consumers resolve the package manifest through the package instead of reading `node_modules` paths (smrt#6324).
