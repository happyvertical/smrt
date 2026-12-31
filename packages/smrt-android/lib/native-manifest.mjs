const PERMISSION = 'android.permission.';

/** Extra OS grants only for options the app declares at package time. */
export function nativeManifest(config) {
  const permissions = [];
  const meta = [];
  const features = [];
  if (config.media || config.computer) {
    permissions.push('CAMERA');
    features.push('<uses-feature android:name="android.hardware.camera.any" android:required="false" />');
  }
  if (config.computer) permissions.push('ACCESS_NETWORK_STATE');
  if (config.location) permissions.push('ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION');
  for (const field of ['location', 'media', 'files']) {
    if (config[field]) {
      meta.push(`<meta-data android:name="com.happyvertical.smrt.android.${field}" android:value="true" />`);
    }
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    ${permissions.map((name) => `<uses-permission android:name="${PERMISSION}${name}" />`).join('\n    ')}
    ${features.join('\n    ')}
    <application>
        ${meta.join('\n        ')}
    </application>
</manifest>
`;
}
