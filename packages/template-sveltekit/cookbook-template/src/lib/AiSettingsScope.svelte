<script lang="ts">
  import { createI18nContext, setI18nContext, useI18n } from '@happyvertical/smrt-ui/i18n';
  import type { Snippet } from 'svelte';
  import { M } from './i18n/cookbook.js';

  let { children }: { children: Snippet } = $props();

  // The shared AI settings form is worded for developers. Inside this scope
  // its main labels are plain ones; every other string is unchanged.
  const parent = useI18n();
  const plain: Record<string, string> = {
    'inference.interface.inference': M['cookbook.settings.ai_connect'],
    'inference.interface.bring_your_own_key': M['cookbook.settings.ai_own_key'],
    'inference.interface.local_model_server': M['cookbook.settings.ai_local_server'],
    'inference.interface.provider': M['cookbook.settings.ai_service'],
    'inference.interface.choose_a_provider': 'ui.connect_ai.key_choose',
    'inference.interface.base_url': 'ui.connect_ai.key_address',
    'inference.interface.the_key_is_stored_on_the_server_and_only_ever_sent_to_this_provider_s_endpoint':
      'ui.connect_ai.key_stored',
    'inference.interface.default_tier': M['cookbook.settings.ai_quality'],
    'inference.interface.default_tier_label': M['cookbook.settings.ai_quality'],
    'inference.interface.tier_cheap': M['cookbook.settings.ai_quality_cheap'],
    'inference.interface.tier_good': M['cookbook.settings.ai_quality_good'],
    'inference.interface.tier_great': M['cookbook.settings.ai_quality_great'],
    'inference.interface.tier_best': M['cookbook.settings.ai_quality_best'],
  };
  setI18nContext(createI18nContext(undefined, parent)).t = (key, vars) =>
    parent.t(plain[key] ?? key, vars);
</script>

{@render children()}
