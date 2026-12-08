---
"@happyvertical/smrt-app-shell": patch
"@happyvertical/smrt-desktop": patch
---

Show the product's own name in packaged desktop apps: the window title now follows the build overlay's `productName`, and the bundler sets `SMRT_APP_SHELL_NAME` from the product `displayName` so the app shell header and Home show it instead of "My app".
