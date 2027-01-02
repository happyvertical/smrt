const PERMISSION = 'android.permission.';

// Android combines the data entries in a filter. Both exact paths use one verified HTTPS host.
export function emailLinkData({ emailSignIn }) {
  return emailSignIn ? `<data android:path="${new URL(emailSignIn).pathname}" />` : '';
}

/** Extra OS grants only for options the app declares at package time. */
export function nativeManifest(config, uploadsManifest = null) {
  if (Boolean(config.uploads) !== Boolean(uploadsManifest)) {
    throw new Error('Native uploads require their manifest fragment');
  }
  const permissions = [];
  const meta = [];
  const features = [];
  const queries = [];
  const components = [];
  if (config.adapters?.includes('speech')) {
    permissions.push('RECORD_AUDIO');
    features.push('<uses-feature android:name="android.hardware.microphone" android:required="false" />');
    queries.push('<intent><action android:name="android.speech.RecognitionService" /></intent>');
  }
  if (config.media || config.computer || config.adapters?.includes('barcode')) {
    permissions.push('CAMERA');
    features.push('<uses-feature android:name="android.hardware.camera.any" android:required="false" />');
  }
  if (config.media) {
    components.push(`<provider android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.photos" android:exported="false" android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/photo_paths" />
        </provider>`);
  }
  if (config.share && (config.media || config.files)) {
    components.push(`<provider android:name=".DeviceShareProvider"
            android:authorities="\${applicationId}.share" android:exported="false" android:grantUriPermissions="true" />`);
  }
  if (config.computer || config.uploads) {
    permissions.push('ACCESS_NETWORK_STATE');
  } else {
    // Camera/MLKit dependencies include this even with computer mode disabled.
    features.push('<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />');
  }
  if (config.location) permissions.push('ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION');
  if (config.clientDir && config.cloud) {
    const callback = new URL(config.cloud.callback);
    components.push(`<activity android:name=".OfflineActivity"
            android:exported="false"
            android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboard|keyboardHidden|navigation|uiMode|density|fontScale"
            android:windowSoftInputMode="adjustResize" />`);
    components.push(`<activity android:name="com.happyvertical.smrt.androidcloud.CloudActivity"
            android:exported="true" android:launchMode="singleTask" android:process=":cloud"
            android:windowSoftInputMode="adjustResize">
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${callback.hostname}" android:path="${callback.pathname}" />
                ${emailLinkData(config.cloud)}
            </intent-filter>
        </activity>`);
  }
  if (config.auth) {
    const redirect = new URL(config.auth.redirectUrl);
    queries.push(`<intent>
            <action android:name="android.intent.action.MAIN" />
            <category android:name="android.intent.category.APP_BROWSER" />
        </intent>`);
    components.push(`<activity android:name=".AuthCallbackActivity" android:exported="true" android:noHistory="true">
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${redirect.hostname}" android:path="${redirect.pathname}" />
            </intent-filter>
        </activity>`);
  }
  if (config.updates) {
    permissions.push('REQUEST_INSTALL_PACKAGES');
    queries.push(`<intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:mimeType="application/vnd.android.package-archive" />
        </intent>`);
    components.push(`<provider android:name=".SmrtUpdateFileProvider"
            android:authorities="\${applicationId}.updates" android:exported="false" android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/smrt_update_paths" />
        </provider>`);
  }
  if (uploadsManifest) {
    const match = /<manifest[^>]*>([\s\S]*?)<application>([\s\S]*?)<\/application>\s*<\/manifest>/.exec(uploadsManifest);
    if (!match) throw new Error('Invalid native uploads manifest fragment');
    features.push(match[1].trim());
    components.push(match[2].trim());
  }
  for (const field of ['location', 'media', 'files', 'share', 'auth', 'updates', 'uploads']) {
    if (config[field]) {
      meta.push(`<meta-data android:name="com.happyvertical.smrt.android.${field}" android:value="true" />`);
    }
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
    ${permissions.map((name) => `<uses-permission android:name="${PERMISSION}${name}" />`).join('\n    ')}
    ${features.join('\n    ')}
    ${queries.length ? `<queries>
        ${queries.join('\n        ')}
    </queries>` : ''}
    <application>
        ${meta.concat(components).join('\n        ')}
    </application>
</manifest>
`;
}
