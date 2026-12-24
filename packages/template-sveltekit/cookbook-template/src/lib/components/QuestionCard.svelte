<script lang="ts">
  // One open question with its answer form. The form posts to the page's own
  // `answer` and `dismiss` actions.
  import { ISO_4217_MINOR_UNITS } from '@happyvertical/smrt-ui/currency';
  import { Alert } from '@happyvertical/smrt-ui/feedback';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { Button } from '@happyvertical/smrt-ui/ui';
  import { enhance, type SubmitFunction } from '$app/forms';
  import { M } from '../i18n/cookbook.js';
  import type { QuestionRow } from '../waiting.js';

  let {
    item,
    busy,
    dismissing,
    submit,
    outcome,
  }: {
    item: QuestionRow;
    /** The id being saved, or ''. */
    busy: string;
    dismissing: boolean;
    submit: SubmitFunction;
    outcome: { tone: 'ok' | 'warn'; text: string } | null;
  } = $props();
  const { t } = useI18n();

  function money(spend: NonNullable<QuestionRow['spend']>): string {
    try {
      const digits = ISO_4217_MINOR_UNITS.get(spend.currency) ?? 2;
      return new Intl.NumberFormat(undefined, {
        style: 'currency', currency: spend.currency, minimumFractionDigits: digits, maximumFractionDigits: digits,
      }).format(spend.amountMinor / 10 ** digits);
    } catch {
      return `${spend.amountMinor} ${spend.currency}`;
    }
  }

  function raisedBy(item: QuestionRow): string {
    if (item.raisedBy.kind === 'earlier') return t(M['cookbook.waiting.raised_by_earlier']);
    if (item.raisedBy.kind === 'client') return t(M['cookbook.waiting.raised_by_client'], { name: item.raisedBy.name });
    return item.raisedBy.task
      ? t(M['cookbook.waiting.raised_by_task'], { task: item.raisedBy.task })
      : t(M['cookbook.waiting.raised_by_assistant']);
  }

  const urgencyLabel = (urgency: string) =>
    t(
      urgency === 'urgent'
        ? M['cookbook.waiting.urgency_urgent']
        : urgency === 'high'
          ? M['cookbook.waiting.urgency_high']
          : urgency === 'low'
            ? M['cookbook.waiting.urgency_low']
            : M['cookbook.waiting.urgency_normal'],
    );

  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : '');
  const inApp = (link: string) => link.startsWith('/');
</script>

<article class="cookbook-question" data-testid="waiting-item" data-question-id={item.id} data-urgency={item.urgency}>
  <p class="cookbook-question__muted">{t(M['cookbook.attention.kind_question'])}</p>
  <div class="cookbook-question__meta">
    <span class="cookbook-question__urgency" data-urgency={item.urgency}>{urgencyLabel(item.urgency)}</span>
    <span class="cookbook-question__muted">{raisedBy(item)}</span>
    {#if item.askedAt}<span class="cookbook-question__muted">{t(M['cookbook.waiting.raised_on'], { date: day(item.askedAt) })}</span>{/if}
  </div>

  <h3 class="cookbook-question__question">{item.prompt}</h3>
  {#if item.brief}<p class="cookbook-question__brief">{item.brief}</p>{/if}

  <section class="cookbook-question__recommendation" aria-label={t(M['cookbook.waiting.recommendation'])} data-testid="waiting-recommendation">
    <h4>{t(M['cookbook.waiting.recommendation'])}</h4>
    <p>{item.recommendation}</p>
  </section>

  {#if item.spend}
    <dl class="cookbook-question__facts" data-testid="waiting-spend">
      <dt>{t(M['cookbook.waiting.spend'])}</dt>
      <dd>
        {item.spend.recurring
          ? t(M['cookbook.waiting.spend_recurring'], { amount: money(item.spend) })
          : t(M['cookbook.waiting.spend_one_time'], { amount: money(item.spend) })}
      </dd>
      <dt>{t(M['cookbook.waiting.unblocks'])}</dt>
      <dd>{item.spend.unblocks}</dd>
    </dl>
  {/if}

  {#if item.link}
    <p class="cookbook-question__link">
      {#if inApp(item.link)}
        <a href={item.link}>{t(M['cookbook.waiting.open_link'])}</a>
      {:else}
        <a href={item.link} rel="noopener noreferrer" target="_blank">{t(M['cookbook.waiting.open_link'])}</a>
        {#if item.linkHost}<span class="cookbook-question__muted" data-testid="waiting-link-host">{t(M['cookbook.waiting.link_host'], { host: item.linkHost })}</span>{/if}
      {/if}
    </p>
  {/if}

  <form
    method="POST"
    action="?/answer"
    class="cookbook-question__answer"
    use:enhance={submit}
  >
    <input type="hidden" name="id" value={item.id} />
    <input type="hidden" name="revision" value={item.revision} />
    <fieldset>
      <legend>{t(M['cookbook.waiting.choose'])}</legend>
      {#each item.options as option (option.id)}
        <label class="cookbook-question__option">
          <input type="radio" name="selectedOptionId" value={option.id} />
          <span>
            <span class="cookbook-question__option-label">{option.label}</span>
            {#if option.recommended}<span class="cookbook-question__tag">{t(M['cookbook.waiting.recommended'])}</span>{/if}
            {#if option.description}<span class="cookbook-question__muted cookbook-question__option-note">{option.description}</span>{/if}
          </span>
        </label>
      {/each}
      <label class="cookbook-question__write">
        <span>{item.options.length ? t(M['cookbook.waiting.write_other']) : t(M['cookbook.waiting.write'])}</span>
        <textarea name="answer" rows="2" maxlength="4000"></textarea>
      </label>
    </fieldset>
    <div class="cookbook-question__actions">
      <Button type="submit" variant="primary" loading={busy === item.id && !dismissing} disabled={busy !== ''}>{t(M['cookbook.waiting.answer'])}</Button>
      <Button type="submit" variant="secondary" formaction="?/dismiss" loading={busy === item.id && dismissing} disabled={busy !== ''}>{t(M['cookbook.waiting.dismiss'])}</Button>
      {#if busy === item.id}<span class="cookbook-question__muted">{t(M['cookbook.waiting.working'])}</span>{/if}
    </div>
  </form>
  {#if outcome}
    <Alert variant={outcome.tone === 'ok' ? 'success' : 'error'}>{outcome.text}</Alert>
  {/if}
</article>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-question {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
      min-inline-size: 0;
      overflow-wrap: anywhere;
    }
    .cookbook-question h3,
    .cookbook-question h4,
    .cookbook-question p,
    .cookbook-question dl,
    .cookbook-question dd {
      margin: 0;
    }
    .cookbook-question__meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 1rem);
    }
    .cookbook-question__urgency,
    .cookbook-question__tag {
      padding: 0.1rem 0.6rem;
      vertical-align: middle;
    }
    .cookbook-question__answer fieldset {
      gap: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-question__recommendation {
      display: grid;
      gap: var(--smrt-spacing-xs, 0.25rem);
      padding: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-question__facts {
      display: grid;
      grid-template-columns: max-content minmax(0, 1fr);
      gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 1rem);
      align-items: baseline;
    }
    .cookbook-question__answer {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
      padding-block-start: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-question__answer fieldset {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      margin: 0;
      padding: 0;
      border: 0;
      min-inline-size: 0;
    }
    .cookbook-question__answer legend {
      padding: 0;
      margin-block-end: var(--smrt-spacing-sm, 0.75rem);
    }
    .cookbook-question__option {
      padding-block: var(--smrt-spacing-xs, 0.25rem);
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: var(--smrt-spacing-sm, 0.75rem);
      align-items: start;
    }
    .cookbook-question__option-note {
      display: block;
    }
    .cookbook-question__write {
      display: grid;
      gap: var(--smrt-spacing-xs, 0.25rem);
    }
    .cookbook-question__write textarea {
      inline-size: 100%;
      box-sizing: border-box;
      padding: var(--smrt-spacing-sm, 0.75rem);
      font: inherit;
      resize: vertical;
    }
    .cookbook-question__actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--smrt-spacing-sm, 0.75rem);
    }
  }

  @layer smrt.theme {
    .cookbook-question__muted,
    .cookbook-question__brief,
    .cookbook-question__facts dt {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-question__question {
      font-size: var(--smrt-typography-title-medium-size);
      font-weight: 600;
    }
    .cookbook-question__recommendation {
      border-inline-start: 0.25rem solid var(--smrt-app-shell-action, var(--smrt-color-primary));
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface-container-high);
    }
    .cookbook-question__recommendation h4 {
      color: var(--smrt-color-on-surface-variant);
      font-size: var(--smrt-typography-body-medium-size);
      font-weight: 600;
    }
    .cookbook-question__urgency,
    .cookbook-question__tag {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-full);
      font-size: var(--smrt-typography-body-medium-size);
      font-weight: 600;
    }
    .cookbook-question__urgency[data-urgency='urgent'],
    .cookbook-question__urgency[data-urgency='high'] {
      border-color: var(--smrt-color-error);
      color: var(--smrt-color-error);
    }
    .cookbook-question__option-label {
      font-weight: 600;
    }
    .cookbook-question__answer {
      border-block-start: var(--smrt-hairline);
    }
    .cookbook-question__answer legend {
      font-weight: 600;
    }
    .cookbook-question__write textarea {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface);
      color: var(--smrt-color-on-surface);
    }
    .cookbook-question a {
      color: var(--smrt-color-primary);
    }
  }
</style>
