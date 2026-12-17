<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../../../../i18n/messages.js';
import type { PageProps } from './$types';

let { data, form }: PageProps = $props();
const { t } = useI18n();
const { review, backHref } = $derived(data);
const conflicts = {
  'pattern-conflict': M['app_shell.legacy_number.pattern_conflict'],
  'number-conflict': M['app_shell.legacy_number.number_conflict'],
  'source-conflict': M['app_shell.legacy_number.source_conflict'],
};
</script>

<svelte:head><title>{t(M['app_shell.legacy_number.title'])}</title></svelte:head>

<div class="smrt-app-shell__page">
  <header class="smrt-app-shell__head">
    <h1>{t(M['app_shell.legacy_number.title'])}</h1>
  </header>

  <div class="smrt-app-shell__card">
    <dl>
      <dt>{t(M['app_shell.legacy_number.reference'])}</dt>
      <dd><bdi>{review.reference}</bdi></dd>
      <dt>{t(M['app_shell.legacy_number.source_date'])}</dt>
      <dd><time datetime={review.date}>{review.date}</time></dd>
      <dt>{t(M['app_shell.legacy_number.series'])}</dt>
      <dd>{t(review.kind === 'invoice' ? M['app_shell.legacy_number.invoice'] : M['app_shell.legacy_number.purchase_order'])}</dd>
      {#if review.preview.ok}
        <dt>{t(M['app_shell.legacy_number.official_number'])}</dt>
        <dd><bdi>{review.preview.number}</bdi></dd>
      {/if}
    </dl>

    {#if form?.problem}
      <p role="alert" class="smrt-app-shell__alert smrt-app-shell__alert-error">
        {t(form.problem === 'invalid' ? M['app_shell.legacy_number.invalid'] : M['app_shell.legacy_number.changed'])}
      </p>
    {/if}

    {#if review.preview.ok}
      <p>{t(M['app_shell.legacy_number.reserve_note'])}</p>
      <form method="POST" class="smrt-app-shell__actions">
        <input type="hidden" name="expectedSettingsRevision" value={review.settingsRevision} />
        <input type="hidden" name="expectedSourceRevision" value={review.sourceRevision} />
        <button type="submit" class="smrt-app-shell__btn smrt-app-shell__btn-primary">
          {t(M['app_shell.legacy_number.reserve'])}
        </button>
        <a class="smrt-app-shell__btn" href={backHref}>{t(M['app_shell.legacy_number.keep'])}</a>
      </form>
    {:else}
      <p>{t(conflicts[review.preview.reason])}</p>
      <a class="smrt-app-shell__btn" href={backHref}>{t(M['app_shell.legacy_number.keep'])}</a>
    {/if}
  </div>
</div>
