// Bundle against the built smrt-web public surface for PackagedWebTests.
import {
  createShellOutbox,
  resolveShellCapabilities,
} from '@happyvertical/smrt-web';

function request(method, params) {
  const port = window.smrtNative;
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    function handle(event) {
      const reply = JSON.parse(event.data);
      if (reply.id !== id) return;
      port.removeEventListener('message', handle);
      if (reply.error) reject(Error(reply.error.code));
      else resolve(reply.result);
    }
    port.addEventListener('message', handle);
    port.postMessage(JSON.stringify({ id, method, params }));
  });
}

async function mount() {
  const offer = await (await fetch('/smrt-shell.json')).json();
  resolveShellCapabilities({ preset: 'offline-capable' }, offer);
  const binding = async () => (await request('auth.status')).uploadBinding;
  const { owner, destination } = await binding();
  const scope = {
    app: 'fixture',
    id: destination,
    target: 'cloud',
    installation: destination,
    principal: owner,
    tenant: owner,
    destination,
    contract: 'v1',
  };
  const queue = createShellOutbox({
    scope,
    async authorize(scope, action) {
      const current = await binding();
      if (
        current.owner === owner &&
        current.destination === destination &&
        (action === 'local' || current.authorized)
      ) {
        return scope;
      }
    },
    transport(command) {
      return request('outbox.submit', { owner, destination, command });
    },
  });
  window.queue = queue;
  window.capturePhoto = () => request('media.capturePhoto');
  window.resumeUploads = () => request('uploads.resume');
  window.ready = true;
}

mount().catch((error) => {
  window.failure = String(error);
});
