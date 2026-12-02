<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { spanishMessages } from '../../../i18n/spanish.js';
import ArticleCard from '../ArticleCard.svelte';
import ContentMetadataFields from '../ContentMetadataFields.svelte';
import ContentTitleField from '../ContentTitleField.svelte';
import ContentTransparencyReport from '../ContentTransparencyReport.svelte';

let {
  initialLocale = 'es',
  direction = 'ltr',
}: { initialLocale?: string; direction?: 'rtl' | 'ltr' } = $props();
const i18n = setI18nContext(
  createI18nContext(
    untrack(() => ({
      locale: initialLocale,
      messages: initialLocale === 'es' ? spanishMessages : {},
    })),
  ),
);
</script>

<div dir={direction} lang={i18n.locale}>
  <button onclick={() => i18n.snapshot = {locale: i18n.locale === 'es' ? 'en' : 'es', messages: i18n.locale === 'es' ? {} : spanishMessages}}>Switch locale</button>
  <ContentTitleField value="User-authored title" />
  <ContentTitleField name="custom-title" value="Untouched domain text" label="Host title" placeholder="Host placeholder" />
  <ContentMetadataFields mode="simple" data={{ author: 'Ada Lovelace', description: 'User-authored summary', tags: ['custom-tag'] }} />
  <ContentTransparencyReport />
  <ArticleCard article={{id: 'article', slug: 'article', title: 'User article', author: 'Ada Lovelace', publish_date: '2026-03-14T12:00:00Z', description: 'User-authored article', tags: []}} />
</div>
