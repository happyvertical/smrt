<script lang="ts">
import SectionBar from '../SectionBar.svelte';
import SectionPage from '../SectionPage.svelte';
import type {
  SectionBarBreadcrumb,
  SectionBarItem,
  SectionBarStatus,
  SectionPageMaxWidth,
} from '../section-bar.js';

let {
  breadcrumbs = [
    { label: 'Projects', href: '/app/projects' },
    { label: 'jobgeni.us' },
  ] as SectionBarBreadcrumb[],
  status = { label: 'Operating', tone: 'success' } as
    | SectionBarStatus
    | undefined,
  tabs = [
    { id: 'overview', label: 'Overview', href: '/app/projects/1', exact: true },
    { id: 'work', label: 'Work', href: '/app/projects/1/work', badge: 4 },
    { id: 'chat', label: 'Chat', href: '/app/projects/1/chat', icon: 'chat' },
  ] as SectionBarItem[],
  currentHref = '/app/projects/1/work',
  ariaLabel,
  useCustomPrefix = false,
  showActions = true,
  maxWidth = 'wide' as SectionPageMaxWidth,
}: {
  breadcrumbs?: SectionBarBreadcrumb[];
  status?: SectionBarStatus;
  tabs?: SectionBarItem[];
  currentHref?: string;
  ariaLabel?: string;
  useCustomPrefix?: boolean;
  showActions?: boolean;
  maxWidth?: SectionPageMaxWidth;
} = $props();
</script>

<main>
  <SectionBar
    breadcrumbs={useCustomPrefix ? [] : breadcrumbs}
    {status}
    {tabs}
    {currentHref}
    {ariaLabel}
    prefix={useCustomPrefix ? customPrefix : undefined}
    actions={showActions ? actionButtons : undefined}
  />
  <SectionPage {maxWidth}>
    <h1>Project overview</h1>
    <p>Details section</p>
  </SectionPage>
</main>

{#snippet customPrefix()}
  <span data-testid="custom-prefix">Custom prefix</span>
{/snippet}

{#snippet actionButtons()}
  <a href="/app/questions?project=1">Review 3</a>
{/snippet}
