<script lang="ts">
import ConfirmDialog from '../src/components/feedback/ConfirmDialog.svelte';
import ConfirmGate from '../src/components/feedback/ConfirmGate.svelte';
import Modal from '../src/components/feedback/Modal.svelte';
import Drawer from '../src/components/feedback/Drawer.svelte';

let modal = $state(false);
let drawer = $state(false);
let confirm = $state(false);
let cancellations = $state(0);
let loading = $state(false);
let gate = $state<ConfirmGate>();
let answer = $state('');
async function ask(lines: number) {
  answer = 'waiting';
  const allowed = await gate?.ask({
    action: 'Delete project',
    target: 'Spring newsletter',
    details: Array.from({ length: lines }, (_, index) => ({ label: `Reason ${index + 1}`, value: 'Nobody has opened it since March.' })),
    confirmLabel: 'Delete',
    destructive: true,
  });
  answer = allowed ? 'allowed' : 'refused';
}
function cancel() {
  cancellations++;
  confirm = false;
}
</script>

<button type="button" onclick={() => { modal = true; }}>Open modal</button>
<button type="button" onclick={() => { drawer = true; }}>Open drawer</button>
<output aria-label="Cancellation count">{cancellations}</output>
<button type="button" onclick={() => ask(1)}>Ask the person</button>
<button type="button" onclick={() => ask(60)}>Ask with a long request</button>
<output aria-label="Agent answer">{answer}</output>
<ConfirmGate bind:this={gate} />
{#snippet actions()}
  <button type="button" onclick={() => { confirm = true; }}>Request confirmation</button>
  <button type="button" onclick={() => { loading = true; confirm = true; }}>Loading confirmation</button>
  <ConfirmDialog open={confirm} title="Remove record" message={richMessage} {loading} oncancel={cancel} onconfirm={() => { confirm = false; }} />
{/snippet}
{#snippet richMessage()}
  Remove <strong>Floor record</strong>?
  <ul><li>Its notes</li><li>Its attachments</li></ul>
{/snippet}
{#if modal}
<Modal bind:open={modal} title="Parent modal" children={actions} />
{/if}
{#if drawer}
<Drawer bind:open={drawer} title="Parent drawer" children={actions} />
{/if}
