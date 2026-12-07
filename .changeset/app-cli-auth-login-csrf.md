---
'@happyvertical/smrt-app-cli': patch
---

`auth login` now sends a JSON content type and body on the device-code start request, so the server's CSRF guard no longer rejects it with HTTP 403. HTTP errors with a plain-text body now include that body in the message.
