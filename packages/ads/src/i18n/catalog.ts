import { enumSpanishMessages } from './enum-catalog.es.js';
import { enumEnglishMessages } from './enum-messages.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';
import { modelSpanishMessages } from './model-catalog.es.js';
import { modelEnglishMessages } from './model-messages.js';
import { modelPluralSpanishMessages } from './model-plural-catalog.es.js';
import { modelPluralEnglishMessages } from './model-plural-messages.js';
import { packageSpanishMessages } from './package-catalog.es.js';
import { packageEnglishMessages } from './package-messages.js';
import { screenFieldSpanishMessages } from './screen-field-catalog.es.js';
import { screenFieldEnglishMessages } from './screen-field-messages.js';

/** Pure authored recipe presentation inventory; no component/runtime imports. */
const baseMessageCatalog = {
  packageName: '@happyvertical/smrt-ads',
  messages: [
    ...Object.entries(fieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(fieldSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    {
      key: 'ads.recipes.ads.campaigns.label',
      locale: 'en',
      template: 'Ads',
    },
    {
      key: 'ads.recipes.ads.campaigns.summary',
      locale: 'en',
      template:
        'Run ad campaigns on your site, choose which ads show where, and see which ones get clicked.',
    },
    {
      key: 'ads.recipes.ads.campaigns.section.label',
      locale: 'en',
      template: 'Grow',
    },
    {
      key: 'ads.recipes.ads.campaigns.section.description',
      locale: 'en',
      template: 'Bring in new customers and reward the people who help.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adgroup.label',
      locale: 'en',
      template: 'Ad campaigns',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adgroup.description',
      locale: 'en',
      template:
        'Each campaign you run, with its dates, budget and where it stands.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adgroup.noun',
      locale: 'en',
      template: 'ad campaign',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.advariation.label',
      locale: 'en',
      template: 'Ads',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.advariation.description',
      locale: 'en',
      template:
        'The ads inside each campaign, how often each shows and how many clicks it got.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.advariation.noun',
      locale: 'en',
      template: 'ad',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adformat.label',
      locale: 'en',
      template: 'Ad sizes',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adformat.description',
      locale: 'en',
      template: 'The shapes and sizes an ad can be, shared by every campaign.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adformat.noun',
      locale: 'en',
      template: 'ad size',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.addeliverytier.label',
      locale: 'en',
      template: 'Priority tiers',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.addeliverytier.description',
      locale: 'en',
      template:
        'The order campaigns are tried in when more than one could show.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.addeliverytier.noun',
      locale: 'en',
      template: 'tier',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.tierid.label',
      locale: 'en',
      template: 'Priority tier',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.startdate.label',
      locale: 'en',
      template: 'Starts on',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.enddate.label',
      locale: 'en',
      template: 'Ends on',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.dailybudget.label',
      locale: 'en',
      template: 'Daily budget',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.totalbudget.label',
      locale: 'en',
      template: 'Total budget',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.contractid.label',
      locale: 'en',
      template: 'Sales contract',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.verticalslug.label',
      locale: 'en',
      template: 'Category',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.groupid.label',
      locale: 'en',
      template: 'Ad campaign',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.formatid.label',
      locale: 'en',
      template: 'Ad size',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.assetid.label',
      locale: 'en',
      template: 'Picture',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.clickurl.label',
      locale: 'en',
      template: 'Link to',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.alttext.label',
      locale: 'en',
      template: 'Words for the picture',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.impressions.label',
      locale: 'en',
      template: 'Times shown',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adformat.fields.formattype.label',
      locale: 'en',
      template: 'Kind',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.addeliverytier.fields.pricingmodel.label',
      locale: 'en',
      template: 'How it is charged',
    },
    {
      key: 'ads.recipes.ads.campaigns.label',
      locale: 'es',
      template: 'Anuncios',
    },
    {
      key: 'ads.recipes.ads.campaigns.summary',
      locale: 'es',
      template:
        'Gestiona campañas publicitarias en tu sitio, elige qué anuncios aparecen en cada lugar y consulta cuáles reciben clics.',
    },
    {
      key: 'ads.recipes.ads.campaigns.section.label',
      locale: 'es',
      template: 'Crecer',
    },
    {
      key: 'ads.recipes.ads.campaigns.section.description',
      locale: 'es',
      template: 'Atrae nuevos clientes y recompensa a quienes te ayudan.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adgroup.label',
      locale: 'es',
      template: 'Campañas publicitarias',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adgroup.description',
      locale: 'es',
      template:
        'Cada campaña que realizas, con sus fechas, presupuesto y estado.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adgroup.noun',
      locale: 'es',
      template: 'campaña publicitaria',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.advariation.label',
      locale: 'es',
      template: 'Anuncios',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.advariation.description',
      locale: 'es',
      template:
        'Los anuncios de cada campaña, la frecuencia con que aparecen y los clics que reciben.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.advariation.noun',
      locale: 'es',
      template: 'anuncio',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adformat.label',
      locale: 'es',
      template: 'Tamaños de anuncios',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adformat.description',
      locale: 'es',
      template:
        'Las formas y tamaños de anuncios que comparten todas las campañas.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.adformat.noun',
      locale: 'es',
      template: 'tamaño de anuncio',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.addeliverytier.label',
      locale: 'es',
      template: 'Niveles de prioridad',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.addeliverytier.description',
      locale: 'es',
      template:
        'El orden en que se prueban las campañas cuando puede aparecer más de una.',
    },
    {
      key: 'ads.recipes.ads.campaigns.nav.addeliverytier.noun',
      locale: 'es',
      template: 'nivel',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.tierid.label',
      locale: 'es',
      template: 'Nivel de prioridad',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.startdate.label',
      locale: 'es',
      template: 'Fecha de inicio',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.enddate.label',
      locale: 'es',
      template: 'Fecha de fin',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.dailybudget.label',
      locale: 'es',
      template: 'Presupuesto diario',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.totalbudget.label',
      locale: 'es',
      template: 'Presupuesto total',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.contractid.label',
      locale: 'es',
      template: 'Contrato de venta',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adgroup.fields.verticalslug.label',
      locale: 'es',
      template: 'Categoría',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.groupid.label',
      locale: 'es',
      template: 'Campaña publicitaria',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.formatid.label',
      locale: 'es',
      template: 'Tamaño de anuncio',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.assetid.label',
      locale: 'es',
      template: 'Imagen',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.clickurl.label',
      locale: 'es',
      template: 'Destino del enlace',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.alttext.label',
      locale: 'es',
      template: 'Texto alternativo de la imagen',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.advariation.fields.impressions.label',
      locale: 'es',
      template: 'Veces mostrado',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.adformat.fields.formattype.label',
      locale: 'es',
      template: 'Tipo',
    },
    {
      key: 'ads.recipes.ads.campaigns.options.addeliverytier.fields.pricingmodel.label',
      locale: 'es',
      template: 'Forma de cobro',
    },
  ],
};

/** Pure qualified presentation defaults join the owning inventory once. */
export const messageCatalog = {
  packageName: baseMessageCatalog.packageName,
  messages: [
    ...baseMessageCatalog.messages,
    ...Object.entries(modelEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(enumEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(enumSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(screenFieldEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(screenFieldSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(modelPluralEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(modelPluralSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
    ...Object.entries(packageEnglishMessages).map(([key, template]) => ({
      key,
      locale: 'en',
      template,
    })),
    ...Object.entries(packageSpanishMessages).map(([key, template]) => ({
      key,
      locale: 'es',
      template,
    })),
  ],
};
