<script lang="ts">
import { createI18nContext, setI18nContext } from '../../../i18n/index.js';
import CurrencyDisplay from '../CurrencyDisplay.svelte';
import DateDisplay from '../DateDisplay.svelte';

let { explicit = false }: { explicit?: boolean } = $props();
const i18n = setI18nContext(createI18nContext({ locale: 'es-ES' }));
</script>

<button onclick={() => i18n.snapshot = { locale: 'en-US', messages: {} }}>Switch locale</button>
<CurrencyDisplay amount={12345} currency="USD" locale={explicit ? 'en-US' : undefined} />
<DateDisplay date="2026-10-01T04:00:00Z" timeZone="America/Edmonton" locale={explicit ? 'en-US' : undefined} />
<DateDisplay date={new Date()} format="relative" locale={explicit ? 'en-US' : undefined} />
