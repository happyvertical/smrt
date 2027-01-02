// Generate a disposable consumer from the *installed* Android package.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildSync } from 'esbuild';

const root = resolve(process.argv[2]);
const manifest = join(root, 'package.json');
if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name !== 'smrt-capture-proof') {
  throw new Error('Use an empty scratch directory with the packed Android package installed.');
}

const base = 'https://proof.invalid';
const scope = 'photo.upload';
const write = (name, data) => writeFileSync(join(root, name), data);
mkdirSync(join(root, 'client'), { recursive: true });
copyFileSync(new URL('index.html', import.meta.url), join(root, 'client/index.html'));
buildSync({
  stdin: { contents: readFileSync(new URL('app.js', import.meta.url), 'utf8'), resolveDir: root },
  outfile: join(root, 'client/app.js'),
  bundle: true,
  format: 'esm',
});
write('package.json', JSON.stringify({ name: 'smrt-capture-proof', displayName: 'Capture', version: process.argv[3] ?? '1.0.0' }));
write('icon.png', Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
));
write('smrt-android.json', JSON.stringify({
  version: 1, app: '.', client: 'client', applicationId: 'invalid.smrt.capture',
  icon: 'icon.png', iconBackground: '#ffffff', files: true, media: true,
  cloud: {
    home: `${base}/`, signIn: `${base}/start`,
    authorization: `${base}/provider`, callback: `${base}/hosted`,
  },
  auth: {
    authorizeUrl: `${base}/authorize`, tokenUrl: `${base}/token`,
    redirectUrl: `${base}/native`, clientId: 'test-only', scope, upload: { origin: base, scope },
  },
  uploads: {
    scope, createUrl: `${base}/uploads`, statusUrl: `${base}/uploads/{uploadId}`,
    signPartsUrl: `${base}/uploads/{uploadId}/parts`, commitUrl: `${base}/uploads/{uploadId}/commit`,
  },
}, null, 2));
