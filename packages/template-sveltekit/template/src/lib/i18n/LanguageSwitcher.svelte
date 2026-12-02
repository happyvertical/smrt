<script lang="ts">
  import { Form, Select } from '@happyvertical/smrt-ui/forms';
  import { Button } from '@happyvertical/smrt-ui/ui';
  import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
  import { M } from './messages.js';
  let { snapshot, enabledLocales }: { snapshot: I18nSnapshot; enabledLocales: readonly string[] } = $props();
  const label = (key: string) => snapshot.messages[key] ?? key;
</script>

<Form action="/language" method="POST" preventDefault={false}>
  <Select name="locale" value={snapshot.locale} aria-label={label(M['app.language.label'])}>
    {#each enabledLocales as locale}
      <option value={locale} lang={locale}>{new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale}</option>
    {/each}
  </Select>
  <Button type="submit">{label(M['app.language.apply'])}</Button>
</Form>
