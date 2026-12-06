import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import Harness from './BusinessReviewHarness.svelte';

it.each([
  'foo_BAR-bAz / caller text',
  'active',
  'marketing.campaign_detail.objective',
])('preserves open campaign objective text exactly through en/es/en: %s', async (objective) => {
  const campaign = Object.freeze({
    id: 'caller',
    campaignKey: 'raw-key',
    name: 'Caller campaign',
    objective,
    status: 'active',
    budgetCents: 12345,
    currency: 'USD',
  });
  const before = JSON.stringify(campaign),
    app = mount(Harness, { target: document.body, props: { campaign } });
  try {
    flushSync();
    for (const locale of ['en', 'es', 'en']) {
      expect(
        document.querySelector('[data-smrt-component="CampaignList"]')
          ?.textContent,
      ).toContain(campaign.objective);
      expect(
        document.querySelector('[data-smrt-component="CampaignDetail"]')
          ?.textContent,
      ).toContain(campaign.objective);
      expect(JSON.stringify(campaign)).toBe(before);
      document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
      await tick();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
