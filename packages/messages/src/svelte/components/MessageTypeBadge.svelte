<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const { t } = i18n;

/**
 * MessageTypeBadge - Icon + label badge for message types
 */
import { Badge } from '@happyvertical/smrt-ui/ui';
import { L } from '../strings.js';
import type { MessageType } from '../types.js';

export interface Props {
  /** Message type to display as a labeled badge. */
  type: MessageType;
  /** Visual size of the badge: small or medium. */
  size?: 'sm' | 'md';
}

const { type, size = 'sm' }: Props = $props();

const _label = $derived.by(() => {
  switch (type) {
    case 'email':
      return t(L['messages.messagetypebadge.email']);
    case 'tweet':
      return t(L['messages.messagetypebadge.tweet']);
    case 'slack':
      return t(L['messages.messagetypebadge.slack']);
    default:
      return type?.trim() ? type : t(L['messages.type.other']);
  }
});

const _variant = $derived.by(() => {
  switch (type) {
    case 'email':
      return 'primary' as const;
    case 'tweet':
      return 'info' as const;
    case 'slack':
      return 'success' as const;
    default:
      return 'default' as const;
  }
});
</script>

<Badge variant={_variant} {size}>
  <span class="smrt-message-type-badge__label" data-smrt-part="label">
    <span class="smrt-message-type-badge__icon" data-smrt-part="icon">{type === 'email' ? '✉' : type === 'tweet' ? '𝕏' : type === 'slack' ? '#' : '✉'}</span>
    {_label}
  </span>
</Badge>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-message-type-badge__label {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }
}

@layer smrt.theme {
  .smrt-message-type-badge__icon {
    font-size: 0.85em;
  }
}

</style>
