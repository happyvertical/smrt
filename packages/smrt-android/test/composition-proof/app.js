import { connectNativeDevice, createDeviceMedia } from '@happyvertical/smrt-android/media';
import { createNativeUploads } from '@happyvertical/smrt-android/uploads';

const { request } = connectNativeDevice(window.smrtNative);
const media = createDeviceMedia(request, { origin: location.origin });
const uploads = createNativeUploads(request);
const element = (id) => document.getElementById(id);
const saved = () => JSON.parse(localStorage.getItem('file'));

async function refresh() {
  element('session').textContent = (await request('auth.status', {})).status;
  element('draft').textContent = saved() ? 'Handle retained' : 'No draft';
  const rows = await uploads.list();
  element('queue').textContent = rows.length ? rows.map((row) => row.state).join(', ') : 'Empty queue';
}

function on(id, action) {
  element(id).onclick = async () => {
    try {
      element('result').textContent = 'Working';
      const status = await action();
      await refresh();
      element('result').textContent = status ?? 'Ready';
    } catch (error) {
      element('result').textContent = error.code ?? error.name;
    }
  };
}

// Keep a single opaque reference even when changing accounts, to test a stale
// caller. Never store media bytes, a name, or an authentication token here.
function capture(file) {
  if (file) localStorage.setItem('file', JSON.stringify({ fileId: file.id, captureId: crypto.randomUUID() }));
}

on('authorize', async () => { await request('auth.start', {}); });
on('logout', async () => { await request('auth.signOut', {}); });
on('pick', async () => capture((await media.pickFiles())[0]));
on('camera', async () => capture(await media.capturePhoto()));
on('read', async () => {
  const stream = await media.open(saved().fileId);
  const bytes = await new Response(stream).arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return 'File ' + Array.from(new Uint8Array(hash).slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
});
on('enqueue', async () => { await uploads.enqueue(saved()); });
on('resume', () => uploads.resume());
on('refresh', refresh);
on('probe', async () => {
  const response = await fetch('https://proof.invalid/probe', { credentials: 'omit' });
  if (!response.ok || !(await response.json()).ok) return 'Fetch rejected';
  const scriptLoaded = await new Promise((resolve) => {
    const script = document.createElement('script');
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    script.src = 'https://proof.invalid/remote.js';
    document.head.append(script);
  });
  const redirected = await fetch('https://proof.invalid/offsite').then(() => true, () => false);
  return scriptLoaded || redirected ? 'Isolation failed' : 'Data received, script and redirect blocked';
});
element('refresh').click();
