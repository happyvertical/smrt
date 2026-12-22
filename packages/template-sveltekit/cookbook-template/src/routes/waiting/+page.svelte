<script lang="ts">
  import { Alert } from '@happyvertical/smrt-ui/feedback';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
  import { Button, Card } from '@happyvertical/smrt-ui/ui';
  import { enhance, type SubmitFunction } from '$app/forms';
  import { M } from '../../lib/i18n/cookbook.js';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const { t } = useI18n();

  type Item = PageProps['data']['items'][number];

  // What the last action did, for the item it was about.
  const DONE_KEYS = {
    answered: 'cookbook.waiting.done_answered',
    dismissed: 'cookbook.waiting.done_dismissed',
    reopened: 'cookbook.waiting.done_reopened',
  } as const;
  const done = $derived(
    form && 'done' in form && typeof form.done === 'string' && form.done in DONE_KEYS ? (form.done as keyof typeof DONE_KEYS) : null,
  );
  const outcome = $derived(
    form && done
      ? { id: form.id, tone: 'ok' as const, text: t(M[DONE_KEYS[done]]) }
      : form && 'code' in form
        ? {
            id: form.id,
            tone: 'warn' as const,
            text: t(form.code === 'stale' ? M['cookbook.waiting.stale'] : form.code === 'invalid' ? M['cookbook.waiting.invalid'] : M['cookbook.waiting.failed']),
          }
        : null,
  );

  let busy = $state('');
  let choice = $state('');

  /** One request at a time: a second press while one is being saved is ignored. */
  const send = (id: string): SubmitFunction => ({ cancel, submitter }) => {
    if (busy) {
      cancel();
      return;
    }
    busy = id;
    choice = submitter?.getAttribute('formaction') ? 'dismiss' : 'answer';
    return async ({ update }) => {
      try {
        await update();
      } finally {
        busy = '';
      }
    };
  };

  function money(spend: NonNullable<Item['spend']>): string {
    try {
      const format = new Intl.NumberFormat(undefined, { style: 'currency', currency: spend.currency });
      const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
      return format.format(spend.amountMinor / 10 ** digits);
    } catch {
      return `${spend.amountMinor} ${spend.currency}`;
    }
  }

  function raisedBy(item: Item): string {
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

<svelte:head><title>{t(M['cookbook.waiting.title'])}</title></svelte:head>

<main class="cookbook-waiting" data-testid="waiting-page">
  <PageHeader title={t(M['cookbook.waiting.title'])} subtitle={t(M['cookbook.waiting.intro'])} />

  <p class="cookbook-waiting__status" role="status" aria-live="polite" data-testid="waiting-status">{outcome && !data.items.some((item) => item.id === outcome.id) ? outcome.text : ''}</p>

  {#if data.unavailable}
    <div data-testid="waiting-unavailable">
      <Alert variant="warning">{t(M['cookbook.waiting.unavailable'])}</Alert>
    </div>
  {:else if data.items.length === 0}
    <div data-testid="waiting-empty">
      <Card padding="none">
        <EmptyState size="sm" title={t(M['cookbook.waiting.empty'])} description={t(M['cookbook.waiting.empty_hint'])} />
      </Card>
    </div>
  {:else}
    <ul class="cookbook-waiting__list" aria-label={t(M['cookbook.waiting.list_label'])}>
      {#each data.items as item (item.id)}
        <li class="cookbook-waiting__item" data-testid="waiting-item" data-question-id={item.id} data-urgency={item.urgency}>
          <div class="cookbook-waiting__meta">
            <span class="cookbook-waiting__urgency" data-urgency={item.urgency}>{urgencyLabel(item.urgency)}</span>
            <span class="cookbook-waiting__muted">{raisedBy(item)}</span>
            {#if item.askedAt}<span class="cookbook-waiting__muted">{t(M['cookbook.waiting.raised_on'], { date: day(item.askedAt) })}</span>{/if}
          </div>

          <h2 class="cookbook-waiting__question">{item.prompt}</h2>
          {#if item.brief}<p class="cookbook-waiting__brief">{item.brief}</p>{/if}

          <section class="cookbook-waiting__recommendation" aria-label={t(M['cookbook.waiting.recommendation'])} data-testid="waiting-recommendation">
            <h3>{t(M['cookbook.waiting.recommendation'])}</h3>
            <p>{item.recommendation}</p>
          </section>

          {#if item.spend}
            <dl class="cookbook-waiting__facts" data-testid="waiting-spend">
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
            <p class="cookbook-waiting__link">
              {#if inApp(item.link)}
                <a href={item.link}>{t(M['cookbook.waiting.open_link'])}</a>
              {:else}
                <a href={item.link} rel="noopener noreferrer" target="_blank">{t(M['cookbook.waiting.open_link'])}</a>
                {#if item.linkHost}<span class="cookbook-waiting__muted" data-testid="waiting-link-host">{t(M['cookbook.waiting.link_host'], { host: item.linkHost })}</span>{/if}
              {/if}
            </p>
          {/if}

          <form
            method="POST"
            action="?/answer"
            class="cookbook-waiting__answer"
            use:enhance={send(item.id)}
          >
            <input type="hidden" name="id" value={item.id} />
            <input type="hidden" name="revision" value={item.revision} />
            <fieldset>
              <legend>{t(M['cookbook.waiting.choose'])}</legend>
              {#each item.options as option (option.id)}
                <label class="cookbook-waiting__option">
                  <input type="radio" name="selectedOptionId" value={option.id} />
                  <span>
                    <span class="cookbook-waiting__option-label">{option.label}</span>
                    {#if option.recommended}<span class="cookbook-waiting__tag">{t(M['cookbook.waiting.recommended'])}</span>{/if}
                    {#if option.description}<span class="cookbook-waiting__muted cookbook-waiting__option-note">{option.description}</span>{/if}
                  </span>
                </label>
              {/each}
              <label class="cookbook-waiting__write">
                <span>{item.options.length ? t(M['cookbook.waiting.write_other']) : t(M['cookbook.waiting.write'])}</span>
                <textarea name="answer" rows="2" maxlength="4000"></textarea>
              </label>
            </fieldset>
            <div class="cookbook-waiting__actions">
              <Button type="submit" variant="primary" loading={busy === item.id && choice === 'answer'} disabled={busy !== ''}>{t(M['cookbook.waiting.answer'])}</Button>
              <Button type="submit" variant="secondary" formaction="?/dismiss" loading={busy === item.id && choice === 'dismiss'} disabled={busy !== ''}>{t(M['cookbook.waiting.dismiss'])}</Button>
              {#if busy === item.id}<span class="cookbook-waiting__muted">{t(M['cookbook.waiting.working'])}</span>{/if}
            </div>
          </form>
          {#if outcome && outcome.id === item.id}
            <Alert variant={outcome.tone === 'ok' ? 'success' : 'error'}>{outcome.text}</Alert>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if !data.unavailable && data.pendingTotal > data.items.length}
    <p class="cookbook-waiting__note" role="status" data-testid="waiting-more">
      {t(M['cookbook.waiting.more'], { shown: data.items.length, total: data.pendingTotal })}
    </p>
  {/if}

  {#if data.resolved.length > 0}
    <section class="cookbook-waiting__resolved" aria-labelledby="waiting-resolved-title" data-testid="waiting-resolved">
      <h2 id="waiting-resolved-title">{t(M['cookbook.waiting.resolved_title'])}</h2>
      <ul class="cookbook-waiting__list">
        {#each data.resolved as item (item.id)}
          <li class="cookbook-waiting__done" data-question-id={item.id} data-status={item.status}>
            <div>
              <p class="cookbook-waiting__done-question">{item.prompt}</p>
              <p class="cookbook-waiting__muted">
                {item.status === 'dismissed'
                  ? t(M['cookbook.waiting.status_dismissed'])
                  : t(M['cookbook.waiting.your_answer'], { answer: item.answer })}
              </p>
            </div>
            <form method="POST" action="?/reopen" use:enhance={send(item.id)}>
              <input type="hidden" name="id" value={item.id} />
              <input type="hidden" name="revision" value={item.revision} />
              <Button type="submit" variant="secondary" size="sm" loading={busy === item.id} disabled={busy !== ''}>{t(M['cookbook.waiting.reopen'])}</Button>
            </form>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-waiting {
      display: grid;
      align-content: start;
      gap: var(--smrt-spacing-lg, 1.25rem);
      max-inline-size: 48rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .cookbook-waiting > :global([data-smrt-component='PageHeader']) {
      margin-block-end: 0;
    }
    .cookbook-waiting__status:empty {
      /* Stays in the tree, so a later outcome is announced. */
      position: absolute;
    }
    .cookbook-waiting h2,
    .cookbook-waiting h3,
    .cookbook-waiting p,
    .cookbook-waiting dl,
    .cookbook-waiting dd {
      margin: 0;
    }
    .cookbook-waiting__list {
      display: grid;
      gap: var(--smrt-spacing-lg, 1.25rem);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .cookbook-waiting__item {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
      margin: 0;
      padding: var(--smrt-spacing-lg, 1.25rem);
      min-inline-size: 0;
    }
    .cookbook-waiting__meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 1rem);
    }
    .cookbook-waiting__urgency,
    .cookbook-waiting__tag {
      padding: 0.1rem 0.6rem;
      vertical-align: middle;
    }
    .cookbook-waiting__answer fieldset {
      gap: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-waiting__status:not(:empty) {
      padding: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
    }
    .cookbook-waiting__recommendation {
      display: grid;
      gap: var(--smrt-spacing-xs, 0.25rem);
      padding: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-waiting__facts {
      display: grid;
      grid-template-columns: max-content minmax(0, 1fr);
      gap: var(--smrt-spacing-xs, 0.25rem) var(--smrt-spacing-md, 1rem);
      align-items: baseline;
    }
    .cookbook-waiting__answer {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
      padding-block-start: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-waiting__answer fieldset {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      margin: 0;
      padding: 0;
      border: 0;
      min-inline-size: 0;
    }
    .cookbook-waiting__answer legend {
      padding: 0;
      margin-block-end: var(--smrt-spacing-sm, 0.75rem);
    }
    .cookbook-waiting__option {
      padding-block: var(--smrt-spacing-xs, 0.25rem);
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: var(--smrt-spacing-sm, 0.75rem);
      align-items: start;
    }
    .cookbook-waiting__option-note {
      display: block;
    }
    .cookbook-waiting__write {
      display: grid;
      gap: var(--smrt-spacing-xs, 0.25rem);
    }
    .cookbook-waiting__write textarea {
      inline-size: 100%;
      box-sizing: border-box;
      padding: var(--smrt-spacing-sm, 0.75rem);
      font: inherit;
      resize: vertical;
    }
    .cookbook-waiting__actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--smrt-spacing-sm, 0.75rem);
    }
    .cookbook-waiting__note {
      padding: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-waiting__resolved {
      display: grid;
      gap: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-waiting__done {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--smrt-spacing-sm, 0.75rem);
      padding: var(--smrt-spacing-md, 1rem);
    }
    @media (max-width: 30rem) {
      .cookbook-waiting {
        padding: var(--smrt-spacing-md, 1rem);
      }
      .cookbook-waiting__item {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .cookbook-waiting__muted,
    .cookbook-waiting__brief,
    .cookbook-waiting__facts dt {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-waiting__status:not(:empty) {
      border: var(--smrt-hairline);
      border-inline-start: 0.25rem solid var(--smrt-app-shell-action, var(--smrt-color-primary));
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface-container-high);
    }
    .cookbook-waiting__item,
    .cookbook-waiting__done {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-lg);
      background: var(--smrt-color-surface-container-low);
    }
    .cookbook-waiting__note {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-md);
    }
    .cookbook-waiting__question {
      font-size: var(--smrt-typography-title-large-size);
      font-weight: 600;
    }
    .cookbook-waiting__recommendation {
      border-inline-start: 0.25rem solid var(--smrt-app-shell-action, var(--smrt-color-primary));
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface-container-high);
    }
    .cookbook-waiting__recommendation h3 {
      color: var(--smrt-color-on-surface-variant);
      font-size: var(--smrt-typography-body-medium-size);
      font-weight: 600;
    }
    .cookbook-waiting__urgency,
    .cookbook-waiting__tag {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-full);
      font-size: var(--smrt-typography-body-medium-size);
      font-weight: 600;
    }
    .cookbook-waiting__urgency[data-urgency='urgent'],
    .cookbook-waiting__urgency[data-urgency='high'] {
      border-color: var(--smrt-color-error);
      color: var(--smrt-color-error);
    }
    .cookbook-waiting__option-label {
      font-weight: 600;
    }
    .cookbook-waiting__answer {
      border-block-start: var(--smrt-hairline);
    }
    .cookbook-waiting__answer legend {
      font-weight: 600;
    }
    .cookbook-waiting__write textarea {
      border: var(--smrt-hairline);
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface);
      color: var(--smrt-color-on-surface);
    }
    .cookbook-waiting__resolved h2 {
      font-size: var(--smrt-typography-title-medium-size);
    }
    .cookbook-waiting a {
      color: var(--smrt-color-primary);
    }
  }
</style>
