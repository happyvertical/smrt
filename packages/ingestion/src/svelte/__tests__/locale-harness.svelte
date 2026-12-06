<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { IntakeReviewHost } from '../../review-dto.js';
import { IntakeInbox } from '../index.js';

let { store, host }: { store: I18nStore; host: IntakeReviewHost } = $props();
setI18nContext(store);
</script>
<main lang={store.locale} dir={store.locale === 'ar' ? 'rtl' : 'ltr'}><IntakeInbox {host} /></main>
