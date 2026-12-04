<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../lib/i18n/notes.js';
const shellI18n = useShellI18n();
const shellT = shellI18n.t;
// A trusted code node occupies the named placeholder without HTML interpolation.
const migrationGuidance = $derived(shellT(ShellM['template_sveltekit.page.migration_guidance'], { command: '\uFFFC' }).split('\uFFFC'));

  import { enhance, type SubmitFunction } from '$app/forms';
  import { invalidate } from '$app/navigation';
  import { Form, FormGroup, Input, Textarea } from '@happyvertical/smrt-ui/forms';
  import { EmptyState } from '@happyvertical/smrt-ui/layout';
  import { Button, Card } from '@happyvertical/smrt-ui/ui';
  import { fromAction } from 'svelte/attachments';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let creating = $state(false);
  let title = $state('');
  let body = $state('');
  let composing = $state(false);

  // The form shows once the owner has notes, or after "Start your first note".
  const showForm = $derived(
    data.canCreate && (data.notes.length > 0 || composing),
  );

  // Match `enhance`'s generics: a SubmitFunction with SvelteKit's default
  // `Record<string, any>` params is not assignable to the action's argument.
  const submit: SubmitFunction<
    Record<string, unknown> | undefined,
    Record<string, unknown> | undefined
  > = () => {
    creating = true;
    return async ({ result, update }) => {
      try {
        await update({ invalidateAll: false, reset: false });
        if (result.type === 'success') {
          title = '';
          body = '';
          await invalidate('smrt:notes');
        }
      } finally {
        creating = false;
      }
    };
  };
</script>

<svelte:head>
  <title>{shellT(ShellM["template_sveltekit.page.notes"])}</title>
</svelte:head>

<main class="smrt-notes-page__root">
  <h1>{shellT(ShellM["template_sveltekit.page.notes"])}</h1>

  {#if data.loadError}
    <Card>
      <p role="alert">{data.loadError}</p>
      <p>{#each migrationGuidance as part, index}{part}{#if index < migrationGuidance.length - 1}<code>pnpm db:migrate</code>{/if}{/each}</p>
    </Card>
  {:else if data.accessMessage}
    <Card>
      <p>{data.accessMessage}</p>
      {#if !data.authenticated}
        <Button href="/setup">{shellT(ShellM["template_sveltekit.page.set_up_this_app"])}</Button>
      {/if}
    </Card>
  {:else}
    {#if showForm}
      <Card>
        <Form
          method="POST"
          action="?/create"
          preventDefault={false}
          {@attach fromAction(enhance, () => submit)}
        >
          <FormGroup label={shellT(ShellM["template_sveltekit.page.title"])} required>
            <Input name="title" bind:value={title} required />
          </FormGroup>
          <FormGroup label={shellT(ShellM["template_sveltekit.page.body"])}>
            <Textarea name="body" bind:value={body} rows={4} />
          </FormGroup>
          {#if form?.error}<p role="alert">{form.error}</p>{/if}
          <div>
            <Button type="submit" loading={creating} disabled={creating}>
              {shellT(ShellM["template_sveltekit.page.add_note"])}
            </Button>
          </div>
        </Form>
      </Card>
    {/if}

    {#if data.notes.length === 0}
      <EmptyState
        title={shellT(ShellM["template_sveltekit.page.start_your_first_note"])}
        description={data.canCreate
          ? shellT(ShellM["template_sveltekit.page.notes_you_add_show_up_here_for_everyone_in_this_workspace"])
          : shellT(ShellM["template_sveltekit.page.notes_will_show_up_here_once_someone_adds_them"])}
        actionLabel={data.canCreate && !composing ? shellT(ShellM["template_sveltekit.page.new_note"]) : undefined}
        onaction={() => {
          composing = true;
        }}
      />
    {:else}
      <ul class="smrt-notes-page__notes">
        {#each data.notes as note (note.id)}
          <li>
            <Card>
              <h2>{note.title}</h2>
              {#if note.body}<p>{note.body}</p>{/if}
            </Card>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-notes-page__root {
    display: grid;
    gap: var(--smrt-spacing-6);
    width: min(100%, 48rem);
    margin-inline: auto;
    padding: var(--smrt-spacing-6) var(--smrt-spacing-4);
  }
  .smrt-notes-page__notes {
    display: grid;
    gap: var(--smrt-spacing-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  h1,
  h2,
  p {
    margin: 0;
  }
}

@layer smrt.theme {
  h2 {
    font: var(--smrt-typography-title-medium-font);
  }
}

</style>
