<!--
  LanguageSwitchSettings: the `languages.settings` recipe's panel. A person
  chooses their language; an administrator sets what the organisation offers.
  Every control calls one operation of the language-switching list.
-->
<script lang="ts">
import {
  LANGUAGE_SWITCH_OPERATIONS,
  type LanguageSwitchOperationName,
  type LanguageSwitchView,
} from '@happyvertical/smrt-languages/switching/operations';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Checkbox, Select } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button, Card } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { failureMessage, M } from '../../i18n/strings.recipe-settings.js';
import OperationTools from './OperationTools.svelte';
import type { LanguageSwitchHost } from './types.js';

export interface Props {
  /** Absent: the panel draws nothing. */
  host?: LanguageSwitchHost;
}

const { host }: Props = $props();
const { t } = useI18n();
const uid = $props.id();

let view = $state.raw<LanguageSwitchView | null>(null);
let failure = $state<string | null>(null);
let busy = $state(false);
let offered = $state<string[]>([]);
let tenantDefault = $state('');

const allowed = (name: LanguageSwitchOperationName) =>
  host?.can?.(name) === true;

function show(next: LanguageSwitchView) {
  view = next;
  offered = [...next.preferences.enabledLocales];
  tenantDefault = next.preferences.defaultLocale;
}

async function run(
  name: LanguageSwitchOperationName,
  input?: Record<string, unknown>,
) {
  if (!host || busy || !allowed(name)) return;
  busy = true;
  failure = null;
  try {
    const result = await host.call(name, input);
    show(result as unknown as LanguageSwitchView);
    if (name !== 'get') host.onchange?.(name, result);
  } catch (error) {
    failure = t(failureMessage(error));
  } finally {
    busy = false;
  }
}

$effect(() => {
  if (allowed('get')) untrack(() => run('get'));
});

function name(locale: string) {
  try {
    return (
      new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale
    );
  } catch {
    return locale;
  }
}

const toggle = (locale: string, on: boolean) => {
  offered = on
    ? [...offered, locale]
    : offered.filter((entry) => entry !== locale);
};
</script>

{#if host}
  <div
    class="smrt-language-switch-settings__root"
    data-smrt-component="LanguageSwitchSettings"
    aria-busy={busy}
  >
    <OperationTools
      group="language-settings"
      operations={LANGUAGE_SWITCH_OPERATIONS}
      {host}
      {allowed}
      onagentwrite={() => run('get')}
    />
    {#if failure}
      <Alert variant="error">{failure}</Alert>
    {/if}
    {#if view && allowed('get')}
      <Card>
        <h3>{t(M['ui.recipe_settings.my_language'])}</h3>
        <label for="{uid}-mine">{t(M['ui.recipe_settings.language'])}</label>
        <Select
          id="{uid}-mine"
          value={view.userLocale ?? ''}
          disabled={busy || !allowed('setMine')}
          onchange={(event) =>
            run('setMine', {
              locale: (event.currentTarget as HTMLSelectElement).value || null,
            })}
        >
          <option value="">
            {t(M['ui.recipe_settings.follow_default'], {
              language: name(view.preferences.defaultLocale),
            })}
          </option>
          {#each view.preferences.enabledLocales as locale (locale)}
            <option value={locale}>{name(locale)}</option>
          {/each}
        </Select>
      </Card>
      {#if allowed('setTenant')}
        <Card>
          <h3>{t(M['ui.recipe_settings.organisation'])}</h3>
          <fieldset>
            <legend>{t(M['ui.recipe_settings.offered'])}</legend>
            {#each view.availableLocales as locale (locale)}
              <Checkbox
                label={name(locale)}
                checked={offered.includes(locale)}
                disabled={busy}
                onchange={(event) =>
                  toggle(
                    locale,
                    (event.currentTarget as HTMLInputElement).checked,
                  )}
              />
            {/each}
          </fieldset>
          <label for="{uid}-default">
            {t(M['ui.recipe_settings.default_language'])}
          </label>
          <Select id="{uid}-default" bind:value={tenantDefault} disabled={busy}>
            {#each offered as locale (locale)}
              <option value={locale}>{name(locale)}</option>
            {/each}
          </Select>
          <div class="smrt-language-switch-settings__actions">
            <Button
              disabled={busy || !offered.includes(tenantDefault)}
              onclick={() =>
                run('setTenant', {
                  defaultLocale: tenantDefault,
                  enabledLocales: offered,
                })}
            >
              {t(M['ui.recipe_settings.save'])}
            </Button>
            {#if allowed('resetTenant') && view.preferencesSource === 'tenant'}
              <Button
                variant="secondary"
                disabled={busy}
                onclick={() => run('resetTenant')}
              >
                {t(M['ui.recipe_settings.reset'])}
              </Button>
            {/if}
          </div>
        </Card>
      {/if}
    {:else if !failure}
      <p>{t(M['ui.recipe_settings.loading'])}</p>
    {/if}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-language-switch-settings__root {
    display: grid;
    gap: var(--smrt-spacing-4);
  }
  .smrt-language-switch-settings__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
    margin-block-start: var(--smrt-spacing-3);
  }
  fieldset {
    display: grid;
    gap: var(--smrt-spacing-2);
    margin: 0 0 var(--smrt-spacing-3);
    padding: 0;
  }
  label {
    display: block;
    margin-block-end: var(--smrt-spacing-1);
  }
}
@layer smrt.theme {
  fieldset {
    border: 0;
  }
}
</style>
