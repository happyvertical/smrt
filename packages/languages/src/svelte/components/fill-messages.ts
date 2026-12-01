import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const fillMessages = defineMessages({
  'languages.fill.title': 'Fill missing translations',
  'languages.fill.preview': 'Preview eligible strings',
  'languages.fill.enqueue': 'Translate selected gaps',
  'languages.fill.refresh': 'Refresh progress',
  'languages.fill.retry': 'Retry missing strings',
  'languages.fill.review': 'Review generated translations',
  'languages.fill.eligible': 'Eligible strings: {count}',
  'languages.fill.failure': 'Translation request failed. Try again.',
  'languages.fill.empty': 'No exact-locale gaps in this selection.',
  'languages.fill.disabled': 'AI translation is disabled.',
  'languages.fill.skipped':
    'Translation was skipped. Check supported languages and AI settings.',
  'languages.fill.pending': 'Queued',
  'languages.fill.running': 'Translating',
  'languages.fill.completed': 'Complete',
  'languages.fill.failed': 'Failed',
  'languages.fill.cancelled': 'Cancelled',
  'languages.fill.scope': '{scope} · {locale}',
  'languages.fill.entry': '{key}: {status}',
  'languages.fill.entryError': '{key}: {status} — {error}',
  'languages.fill.enqueueError': '{key}: {error}',
});
