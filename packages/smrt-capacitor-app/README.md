# @happyvertical/smrt-capacitor-app

Kit for **bundled** Capacitor apps where a static web app ships inside the
installer, opens offline, and authenticates against an API with opaque bearer
sessions. Live-site WebView cookie shells continue to use
`@happyvertical/smrt-capacitor-session`.

## Shell kit (`./config`, `./bundle`, `./validate`)

```ts
import { defineBundledAppConfig } from '@happyvertical/smrt-capacitor-app/config';

export default defineBundledAppConfig({
  appId: 'com.example.fieldapp',
  appName: 'Field App',
  environment: 'production',
  apiBaseUrl: 'https://api.example.test',
  webDir: 'www',
  allowedPlugins: ['SmrtSecureStorage', 'SmrtDevice'],
  allowedPermissions: ['android.permission.INTERNET'],
});
```

Copy a built static web app into the Capacitor shell:

```bash
smrt-capacitor-app bundle --source ../web/build --target ./www
```

Validate the synced shell project in CI without the Android SDK or Gradle:

```bash
smrt-capacitor-app validate \
  --project . \
  --app-id com.example.fieldapp \
  --env production \
  --allow-plugin SmrtSecureStorage \
  --allow-plugin SmrtDevice \
  --allow-permission android.permission.INTERNET
```
