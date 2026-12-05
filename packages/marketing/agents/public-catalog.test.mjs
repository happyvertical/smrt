import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const packageName = '@happyvertical/smrt-marketing';

test('the built Node catalog exports the entire owned inventory in canonical order', async () => {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      assert.doesNotMatch(specifier, /^(?:svelte(?:\/|$)|@happyvertical\/smrt-ui\/i18n$)/);
      return nextResolve(specifier, context);
    },
  });
  try {
    const { messageCatalog } = await import('@happyvertical/smrt-marketing/i18n/catalog');
    const { packageCatalogs } = await import('@happyvertical/smrt-marketing/i18n/catalogs');
    assert.deepEqual(
      packageCatalogs.find((catalog) => catalog.packageName === packageName),
      messageCatalog,
    );
    assert.equal(messageCatalog.packageName, packageName);
    assert(messageCatalog.messages.length > 0);
    const records = messageCatalog.messages.map(({ key, locale }) =>
      JSON.stringify([key, locale]),
    );
    assert.deepEqual(records, [...records].sort());
    assert.equal(new Set(records).size, records.length);
    for (const message of messageCatalog.messages) {
      assert.equal(message.packageName, packageName);
    }
  } finally {
    hooks.deregister();
  }
});

test('the published recipe has lowercase navigation nouns and independent field captions', async () => {
  const { localizeRecipeDefinition } = await import(
    '@happyvertical/smrt-core/cookbook/engine'
  );
  const { messageCatalog } = await import(
    '@happyvertical/smrt-marketing/i18n/catalog'
  );
  const { default: manifest } = await import(
    '@happyvertical/smrt-marketing/manifest',
    { with: { type: 'json' } },
  );
  const recipe = manifest.recipes.find(({ id }) => id === 'marketing.campaigns');
  const channelModel = `${packageName}:CampaignChannel`;
  const metricModel = `${packageName}:CampaignMetricSnapshot`;
  const navKeys = [
    'marketing.recipes.campaign_noun',
    'marketing.recipes.channel_noun',
  ];

  assert.deepEqual(recipe.nav.map(({ noun }) => noun), ['campaign', 'channel']);
  assert.deepEqual(recipe.nav.map(({ nounKey }) => nounKey), navKeys);
  assert.equal(recipe.options[channelModel].fields.campaignId.labelKey, 'marketing.recipes.campaign');
  assert.equal(recipe.options[metricModel].fields.campaignId.labelKey, 'marketing.recipes.campaign');
  assert.equal(recipe.options[metricModel].fields.campaignChannelId.labelKey, 'marketing.recipes.channel');

  const original = JSON.stringify(recipe);
  for (const [locale, nouns, labels] of [
    ['en', ['campaign', 'channel'], ['Campaign', 'Campaign', 'Channel']],
    ['es', ['campaña', 'canal'], ['Campaña', 'Campaña', 'Canal']],
  ]) {
    const strings = new Map(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    );
    const resolved = localizeRecipeDefinition(
      recipe,
      (key) => strings.get(key) ?? key,
    );
    const channelFields = resolved.options[channelModel].fields;
    const metricFields = resolved.options[metricModel].fields;
    assert.deepEqual(resolved.nav.map(({ noun }) => noun), nouns);
    assert.deepEqual(
      [
        channelFields.campaignId.label,
        metricFields.campaignId.label,
        metricFields.campaignChannelId.label,
      ],
      labels,
    );

    const overrides = new Map(
      navKeys.map((key, index) => [key, `Custom noun ${index + 1}`]),
    );
    const edited = localizeRecipeDefinition(
      recipe,
      (key) => overrides.get(key) ?? strings.get(key) ?? key,
    );
    assert.deepEqual(
      edited.nav,
      resolved.nav.map((nav) => ({ ...nav, noun: overrides.get(nav.nounKey) })),
    );
    assert.deepEqual(edited.options, resolved.options);
  }
  assert.equal(JSON.stringify(recipe), original);
});
