<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../i18n/messages.js';

const { t } = useI18n();
interface Binding {
  tier: string;
  provider: string | null;
  model: string | null;
  provenance: string;
}

let {
  review,
  outcome,
}: {
  review: { id: string; current: Binding; proposed: Binding } | null;
  outcome?: string;
} = $props();

const sources: Record<string, string> = {
  'owner-key': M['app_shell.model_review.saved_api'],
  'local-connection': M['app_shell.model_review.local'],
  configured: M['app_shell.model_review.deployment'],
  'app-tier': M['app_shell.model_review.app_tier'],
  'tenant-tier': M['app_shell.model_review.tenant_tier'],
};
</script>

{#if outcome === 'confirmed'}
  <p role="status">{t(M['app_shell.model_review.confirmed'])}</p>
{:else if outcome === 'cancelled'}
  <p role="status">{t(M['app_shell.model_review.cancelled'])}</p>
{:else if review}
  <section aria-labelledby="model-review-title">
    <h2 id="model-review-title">{t(M['app_shell.model_review.review'])}</h2>
    <dl>
      <dt>{t(M['app_shell.model_review.current'])}</dt>
      <dd>{review.current.model} · {review.current.provider} · {review.current.tier} · {t(sources[review.current.provenance])}</dd>
      <dt>{t(M['app_shell.model_review.proposed'])}</dt>
      <dd>{review.proposed.model} · {review.proposed.provider} · {review.proposed.tier} · {t(sources[review.proposed.provenance])}</dd>
    </dl>
    {#if outcome === 'failed'}
      <p role="alert">{t(M['app_shell.model_review.failed'])}</p>
    {/if}
    <form method="POST">
      <input type="hidden" name="proposal" value={review.id} />
      <button class="smrt-app-shell__btn smrt-app-shell__btn-primary" formaction="?/confirmModelReview&amp;modelReview={review.id}">{t(M['app_shell.model_review.confirm'])}</button>
      <button class="smrt-app-shell__btn" formaction="?/cancelModelReview&amp;modelReview={review.id}">{t(M['app_shell.model_review.cancel'])}</button>
    </form>
  </section>
{:else if outcome === 'stale'}
  <p role="alert">{t(M['app_shell.model_review.stale'])}</p>
{:else}
  <p role="status">{t(M['app_shell.model_review.unavailable'])}</p>
{/if}
