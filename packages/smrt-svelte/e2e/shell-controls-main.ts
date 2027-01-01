import { ShellControls } from '@happyvertical/smrt-svelte/web';
import {
  createShellConnections,
  createShellOutbox,
  resolveShellCapabilities,
} from '@happyvertical/smrt-web';
import { mount } from 'svelte';

const north = {
  id: 'north',
  tenant: 'tenant-a',
  target: 'cloud',
  installation: 'fixture',
  principal: 'reporter',
} as const;
const connections = createShellConnections({
  app: 'fixture',
  capabilities: resolveShellCapabilities({ preset: 'offline-capable' }),
  connections: [north, { ...north, id: 'south', tenant: 'tenant-b' }],
  async authorize({ tenant, principal }) {
    return {
      target: 'cloud',
      scope: {
        app: 'fixture',
        server: 'fixture',
        tenant,
        principal,
        authorization: 'test',
        contract: 'v1',
      },
    };
  },
  async signOut() {},
});

async function start() {
  await connections.select(north.id);
  const outbox = createShellOutbox({
    scope: { ...north, app: 'fixture', contract: 'v1', destination: 'submit' },
    async authorize(scope, action) {
      return action === 'local' && connections.matches(scope)
        ? scope
        : undefined;
    },
    async transport() {
      throw new Error('A saved draft cannot be sent by mounting the controls.');
    },
  });
  if (new URL(location.href).searchParams.has('save')) {
    await outbox.save({ payload: { title: 'private draft' } });
    history.replaceState(null, '', location.pathname);
  }
  mount(ShellControls, {
    target: document.body,
    props: {
      connections,
      outbox,
      label: ({ id }) => (id === 'north' ? 'North' : 'South'),
    },
  });
  connections.subscribe(() => {
    if (!connections.matches(outbox.scope)) void outbox.dispose();
  });
}
void start();
