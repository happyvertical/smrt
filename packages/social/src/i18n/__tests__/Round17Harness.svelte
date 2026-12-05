<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { type ComponentProps, untrack } from 'svelte';
import SocialAccountSettings from '../../svelte/components/SocialAccountSettings.svelte';

interface Props {
  snapshot: I18nSnapshot;
  settings: ComponentProps<typeof SocialAccountSettings>;
}

let { snapshot, settings }: Props = $props();
setI18nContext(createI18nContext(untrack(() => snapshot)));
</script>

<SocialAccountSettings {...settings} />
