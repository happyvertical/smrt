<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../lib/i18n/cookbook.js';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { PageProps } from './$types';

const { t } = useI18n();

let { data }: PageProps = $props();
</script>

<main class="operations">
  <h1>{t(M['cookbook.native.operations'])}</h1>
  {#if data.canReview}
    <div class="owner-tools">
      <Button href="/operations/review">{t(M['cookbook.native.review'])}</Button>
      {#if data.workbook}<Button href="/workbook" variant="secondary">{t(M['cookbook.workbook.title'])}</Button>{/if}
    </div>
  {/if}
  {#each data.commands as command (command.href)}
    <section>
      <Button href={command.href}>{command.title}</Button>
      <p>{command.consequence}</p>
    </section>
  {/each}
  {#if data.reports}<Button href="/reports">{t(M['cookbook.native.open_reports'])}</Button>{/if}
  {#if !data.commands.length && !data.reports}
    <p>{t(M['cookbook.native.no_operations'])}</p>
  {/if}
</main>

<style>
  .operations { display: grid; gap: var(--smrt-spacing-4); margin: var(--smrt-spacing-4); }
  .owner-tools { display: flex; flex-wrap: wrap; gap: var(--smrt-spacing-3); }
  section { display: grid; justify-items: start; gap: var(--smrt-spacing-1); }
</style>
