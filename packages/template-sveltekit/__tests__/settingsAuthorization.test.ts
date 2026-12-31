import { describe, expect, it, vi } from "vitest";
import { messageCatalog as inferenceCatalog } from "@happyvertical/smrt-inference/i18n/catalog";
import type { RequestEvent } from "@sveltejs/kit";
import {
  type InferenceSettingsController,
  createInferenceSettingsController,
  createInferenceSettingsHost,
} from "@happyvertical/smrt-inference/server";
import {
  createInferenceSettingsPage,
  requireSettingsSession,
} from "../template/src/lib/server/inference-settings-page.js";
const wiring = vi.hoisted(() => ({
  controller: undefined as InferenceSettingsController | undefined,
}));
const prompt = vi.hoisted(() => ({
  tenant: vi.fn(async () => undefined),
  app: vi.fn(async () => undefined),
}));
vi.mock("#lib/server/settings.js", () => ({
  PROMPTS_CUSTOMIZE_PERMISSION: "prompts.customize",
  requireSettingsSession,
  inferenceSettingsController: () => {
    if (!wiring.controller)
      throw new Error("Controller fixture not initialized");
    return wiring.controller;
  },
  promptSettingsService: async () => ({
    setTenantPromptOverride: prompt.tenant,
    setAppPromptOverride: prompt.app,
  }),
  settingsFailure: () => ({ status: 400, error: "Unexpected failure" }),
}));
vi.mock("#lib/server/i18n.js", () => ({
  nativeLanguageSnapshot: async (event: RequestEvent) => {
    const locale = event.url.searchParams.get('lang') === 'es' ? 'es' : 'en';
    const snapshot = { messages: {
      ...Object.fromEntries(inferenceCatalog.messages.filter(message => message.locale === locale).map(message => [message.key, message.template])),
      'app.settings.changeDenied': 'No permitido.',
    } };
    event.locals.i18n = snapshot;
    return snapshot;
  },
}));
import { actions as prompts } from "../template/src/routes/settings/prompts/+page.server.js";
function setup(customError?: string) {
  const save = vi.fn(
    async (
      _kind: string,
      _surface: string,
      _input: {
        scope: "tenant" | "user";
        payload: unknown;
        revision: string | null;
      },
    ) => {
      if (customError !== undefined) throw new Error(customError);
      return { ok: true as const };
    },
  );
  const controller = createInferenceSettingsController({
    host: createInferenceSettingsHost({
      database: async () => {
        throw new Error("Database must not be touched");
      },
    }),
    preferenceStore: async () => ({
      load: async () => ({
        tenant: { payload: {}, revision: null },
        user: null,
        issues: [],
        canCustomize: { tenant: true, user: true },
      }),
      save,
      reset: async () => ({ ok: true }),
    }),
  });
  return { controller, save, page: createInferenceSettingsPage(controller) };
}
function event(can: boolean, invalid = true, lang = "es"): RequestEvent {
  const body = new FormData();
  body.set(
    "payload",
    invalid ? "{bad json" : JSON.stringify({ provider: "openai" }),
  );
  // Route harness supplies exactly the framework fields these real actions consume.
  return {
    request: new Request("http://localhost/settings/inference", {
      method: "POST",
      body,
    }),
    url: new URL(`http://localhost/settings/inference?lang=${lang}`),
    locals: {
      user: { id: "actor" },
      tenantId: "tenant",
      permissions: can ? ["inference.customize", "prompts.customize"] : [],
      i18n: {
        messages: {
          "inference.presentation.not_allowed":
            lang === "es"
              ? "No puedes cambiar esta configuración."
              : "You are not allowed to change this setting.",
        },
      },
    },
  } as RequestEvent;
}
describe("actual settings authorization precedes untrusted payload parsing", () => {
  for (const name of [
    "saveKey",
    "saveTier",
    "saveDefaultTier",
    "saveAlias",
    "saveFusion",
    "saveTranscripts",
  ]) {
    it(`${name} denies before parsing but authorized malformed payload stays 400`, async () => {
      const { page } = setup();
      const denied = event(false);
      const result = await page.actions[name](denied);
      expect(result).toMatchObject({
        status: 403,
        data: { error: "No puedes cambiar esta configuración." },
      });
      expect(denied.request.bodyUsed).toBe(false);
      const allowed = event(true);
      await expect(page.actions[name](allowed)).rejects.toMatchObject({
        status: 400,
      });
      expect(allowed.request.bodyUsed).toBe(true);
    });
  }
  it("copied inference actions initialize Spanish presentation without granting anonymous or member authority", async () => {
    wiring.controller = setup().controller;
    const copied = await import(
      "../template/src/routes/settings/inference/+page.server.js"
    );
    const denied = event(false);
    delete denied.locals.i18n;
    expect(await copied.actions.saveKey(denied)).toMatchObject({
      status: 403,
      data: { error: inferenceCatalog.messages.find(message => message.locale === 'es' && message.key === 'inference.presentation.not_allowed')!.template },
    });
    expect(denied.request.bodyUsed).toBe(false);
    const anonymous = event(false);
    anonymous.locals.user = null;
    anonymous.locals.tenantId = null;
    delete anonymous.locals.i18n;
    await expect(copied.actions.saveTier(anonymous)).rejects.toMatchObject({
      status: 401,
    });
    expect(anonymous.request.bodyUsed).toBe(false);
  });

  it("preserves legitimate USER defaults for a non-customizer", async () => {
    const { page, save } = setup();
    expect(await page.actions.saveDefaults(event(false, false))).toMatchObject({
      ok: true,
    });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][2]).toMatchObject({
      scope: "user",
      payload: { provider: "openai" },
    });
  });
  it('keeps customizer defaults in tenant scope', async () => {
    const { page, save } = setup();
    expect(await page.actions.saveDefaults(event(true, false))).toMatchObject({ ok: true });
    expect(save.mock.calls[0][2]).toMatchObject({ scope: 'tenant', payload: { provider: 'openai' } });
  });

  it("keeps downstream custom exceptions literal even when they resemble owned feedback", async () => {
    const { page } = setup("The change was refused.");
    expect(await page.actions.saveDefaults(event(false, false))).toMatchObject({
      status: 400,
      data: { error: "The change was refused." },
    });
  });

  it("forwards concurrent request translators without a shared locale", async () => {
    const { page } = setup();
    const [es, en] = await Promise.all([
      page.actions.saveKey(event(false, true, "es")),
      page.actions.saveKey(event(false, true, "en")),
    ]);
    expect(es).toMatchObject({
      data: { error: "No puedes cambiar esta configuración." },
    });
    expect(en).toMatchObject({
      data: { error: "You are not allowed to change this setting." },
    });
  });
  it("copied prompt action refuses before reading a denied malformed body", async () => {
    const denied = event(false);
    denied.request = new Request("http://localhost/settings/prompts", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=missing" },
      body: "not a multipart body",
    });
    expect(await prompts.savePrompt(denied)).toMatchObject({
      status: 403,
      data: { error: "No permitido." },
    });
    expect(denied.request.bodyUsed).toBe(false);
    expect(prompt.tenant).not.toHaveBeenCalled();
    const allowed = event(true, false);
    const form = new FormData();
    form.set("key", "user.prompt");
    form.set("tenantOverride", "on");
    form.set("tenantTemplate", "Raw tenant template");
    form.set("appOverride", "on");
    form.set("appTemplate", "Raw app template");
    allowed.request = new Request("http://localhost/settings/prompts", {
      method: "POST",
      body: form,
    });
    expect(await prompts.savePrompt(allowed)).toHaveProperty("message");
    expect(prompt.tenant).toHaveBeenCalledWith(
      "user.prompt",
      "tenant",
      "Raw tenant template",
    );
    expect(prompt.app).toHaveBeenCalledWith("user.prompt", "Raw app template");
  });
});
