<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import type { IntakeReviewHost } from '../../review-dto.js';
import IntakeReview from '../components/IntakeReview.svelte';

let { store, host }: { store: I18nStore; host: IntakeReviewHost } = $props();
setI18nContext(store);
</script>
<IntakeReview {host} itemId="item" />
