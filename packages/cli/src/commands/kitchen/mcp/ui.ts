import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  interfaceEnglishMessages,
  interfaceSpanishMessages,
} from '../../../i18n/interface-messages.js';
import { KITCHEN_BRIDGE } from './bridge.js';

/** Opt-in desktop capability probe. This is not the Planner UI. */
export const KITCHEN_UI_URI = 'ui://smrt-kitchen/capability-v1.html';
export const KITCHEN_UI_MIME = 'text/html;profile=mcp-app';

export const KITCHEN_UI_RESOURCE = {
  uri: KITCHEN_UI_URI,
  name: 'SMRT Kitchen desktop capability check',
  mimeType: KITCHEN_UI_MIME,
};

// Catalog text stays data in both HTML and script contexts, never executable markup.
function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (character) => {
    return (
      {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      }[character] ?? character
    );
  });
}
const probeMessages = JSON.stringify({
  en: interfaceEnglishMessages,
  es: interfaceSpanishMessages,
}).replace(/</g, '\\u003c');

export const KITCHEN_UI_CONTENT = {
  ...KITCHEN_UI_RESOURCE,
  text: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${KITCHEN_BRIDGE}
<title>${escapeHtml(interfaceEnglishMessages['cli.probe.title'])}</title></head>
<body><main><h1>SMRT Kitchen</h1>
<p id="smrt-probe-rendered">${escapeHtml(interfaceEnglishMessages['cli.probe.rendered'])}</p>
<p id="smrt-probe-continue">${escapeHtml(interfaceEnglishMessages['cli.probe.continue'])}</p>
</main><script>
(() => {
  const messages = ${probeMessages};
  // resources/read cannot know the guest locale: English is the unknown-host phase.
  window.smrtKitchen.subscribeHostContext((context) => {
    let locale = 'en';
    if (typeof context.locale === 'string') {
      try {
        const language = Intl.getCanonicalLocales(context.locale)[0]?.split('-')[0];
        if (language === 'es') locale = 'es';
      } catch { /* Malformed and unsupported locales explicitly fall back to English. */ }
    }
    const text = messages[locale];
    document.documentElement.lang = locale;
    document.documentElement.dir = 'ltr';
    document.title = text['cli.probe.title'];
    document.getElementById('smrt-probe-rendered').textContent = text['cli.probe.rendered'];
    document.getElementById('smrt-probe-continue').textContent = text['cli.probe.continue'];
  });
})();
</script></body></html>`,
  _meta: {
    ui: {
      prefersBorder: true,
      csp: { connectDomains: [], resourceDomains: [] },
    },
  },
};

/** Load only an operator-selected local artifact; tool arguments never choose files. */
export function loadPlannerUi(file: string, resumePlanId?: string) {
  const html = readFileSync(file, 'utf8');
  if (!/<head(?:\s[^>]*)?>/i.test(html)) {
    throw new Error(
      'Planner UI must be a complete self-contained HTML document',
    );
  }
  const digest = createHash('sha256').update(html).digest('hex').slice(0, 16);
  const bootstrap = `<script>window.__smrtKitchenUiVersion=${JSON.stringify(digest)};window.__smrtKitchenReloadPlanId=${JSON.stringify(resumePlanId ?? '').replace(/</g, '\\u003c')};</script>`;
  const text = html.replace(
    /<head(?:\s[^>]*)?>/i,
    (head) => head + bootstrap + KITCHEN_BRIDGE,
  );
  return {
    ...KITCHEN_UI_CONTENT,
    uri: `ui://smrt-kitchen/planner-${digest}.html`,
    name: 'SMRT Planner',
    text,
  };
}
