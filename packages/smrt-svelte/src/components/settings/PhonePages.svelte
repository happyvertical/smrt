<!--
  PhonePages: for the app's pages on a paired phone. A link to a page that is
  open on the computer only says so, instead of leading to an error.
-->
<script lang="ts">
import { Modal } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../i18n/strings.local-services.js';
import { opensOnPhone } from './phone-pages.js';

let {
  pages,
}: {
  /** What the phone listener serves. */
  pages: readonly string[];
} = $props();
const { t } = useI18n();
let blocked = $state(false);

function check(event: MouseEvent) {
  const link =
    event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>('a[href]')
      : null;
  if (!link) return;
  const to = new URL(link.href, location.href);
  if (to.origin !== location.origin || opensOnPhone(pages, to.pathname)) return;
  event.preventDefault();
  event.stopPropagation();
  blocked = true;
}
</script>

<svelte:window onclickcapture={check} />

<Modal bind:open={blocked} size="sm" title={t(M['ui.phone_pages.title'])}>
  <p>{t(M['ui.phone_pages.body'])}</p>
</Modal>
