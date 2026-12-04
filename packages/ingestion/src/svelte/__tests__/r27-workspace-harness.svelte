<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import type { IntakeReviewHost } from '../../review-dto.js';
import { IntakeWorkspace } from '../index.js';

let { store, host }: { store: I18nStore; host: IntakeReviewHost } = $props();
setI18nContext(untrack(() => store));
</script>
<IntakeWorkspace {host} pollMs={10} />
