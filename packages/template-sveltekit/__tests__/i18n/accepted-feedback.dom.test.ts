import { createI18nContext } from "@happyvertical/smrt-ui/i18n";
import { mount, tick, unmount } from "svelte";
import { afterEach, expect, it, vi } from "vitest";
import { messageCatalog } from "../../src/i18n/catalog.js";
const state = vi.hoisted(() => ({
  outcome: { ok: true } as { ok: boolean; error?: string },
}));
vi.mock("@happyvertical/smrt-template-sveltekit/host/sveltekit-client", () => ({
  postSetting: vi.fn(async () => state.outcome),
}));
vi.mock("@happyvertical/smrt-svelte/app", async () => ({
  ShellSettingsPage: (await import("./AcceptedFeedbackFrame.svelte")).default,
}));
vi.mock("@happyvertical/smrt-inference/svelte", async () => ({
  InferenceSettingsPanel: (await import("./AcceptedFeedbackProbe.svelte"))
    .default,
}));
vi.mock("#lib/components/MaterializedReportDrilldown.svelte", async () => ({
  default: (await import("./AcceptedFeedbackProbe.svelte")).default,
}));
vi.mock("@happyvertical/smrt-reports/svelte", async () => ({
  MaterializedReportTable: (await import("./AcceptedFeedbackProbe.svelte"))
    .default,
}));
import Harness from "./AcceptedFeedbackHarness.svelte";
import { postSetting } from "@happyvertical/smrt-template-sveltekit/host/sveltekit-client";
const messages = (locale: string) =>
  Object.fromEntries(
    messageCatalog.messages
      .filter((row) => row.locale === locale)
      .map((row) => [row.key, row.template]),
  );
const instances: Array<ReturnType<typeof mount>> = [];
afterEach(async () => {
  for (const instance of instances) await unmount(instance);
  instances.length = 0;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function render(kind: string) {
  const target = document.createElement("div");
  document.body.append(target);
  const store = createI18nContext({ locale: "en", messages: messages("en") });
  instances.push(mount(Harness, { target, props: { store, kind } }));
  await tick();
  return { target, store };
}
async function switchTo(
  store: ReturnType<typeof createI18nContext>,
  locale: string,
) {
  store.snapshot = { locale, messages: messages(locale) };
  await tick();
}
it("actual report catch feedback changes EN/ES/EN without refetch", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  const { target, store } = await render("report");
  target.querySelector("button")!.click();
  await vi.waitFor(() =>
    expect(target.querySelector("[role=alert]")).toBeTruthy(),
  );
  expect(target.textContent).toContain("Report drilldown unavailable");
  await switchTo(store, "es");
  expect(target.textContent).not.toContain("Report drilldown unavailable");
  expect(document.title).toBe("Raw report");
  await switchTo(store, "en");
  expect(target.textContent).toContain("Report drilldown unavailable");
  expect(fetch).toHaveBeenCalledOnce();
});
it("ignores stale drilldown responses and preserves fresh raw contributor data", async () => {
  let first: (response: Response) => void = () => {};
  let second: (response: Response) => void = () => {};
  const raw = { party: "Raw <customer>", identity: "literal-id", amount: 1234 };
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      () => new Promise<Response>((resolve) => (first = resolve)),
    )
    .mockImplementationOnce(
      () => new Promise<Response>((resolve) => (second = resolve)),
    )
    .mockResolvedValueOnce(Response.json(raw));
  vi.stubGlobal("fetch", fetch);
  const { target } = await render("report");
  const button = target.querySelector("button")!;
  button.click();
  button.click();
  second(new Response(null, { status: 503 }));
  await vi.waitFor(() =>
    expect(target.textContent).toContain("Report drilldown unavailable"),
  );
  first(Response.json({ party: "Stale contributor" }));
  await tick();
  await tick();
  expect(target.textContent).not.toContain("Stale contributor");
  button.click();
  await vi.waitFor(() =>
    expect(target.querySelector("[data-raw]")?.textContent).toBe(
      JSON.stringify(raw),
    ),
  );
  expect(target.querySelector("customer")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(3);
});
it.each([
  { ok: true },
  { ok: false },
])("actual inference owned feedback remains reactive for %j", async (outcome) => {
  state.outcome = outcome;
  const { target, store } = await render("inference");
  Array.from(target.querySelectorAll("button"))
    .find((button) => button.textContent === "Save settings")!
    .click();
  await tick();
  await tick();
  const en = target.querySelector("[data-message], [role=alert]")!.textContent;
  await switchTo(store, "es");
  expect(
    target.querySelector("[data-message], [role=alert]")!.textContent,
  ).not.toBe(en);
  await switchTo(store, "en");
  expect(
    target.querySelector("[data-message], [role=alert]")!.textContent,
  ).toBe(en);
  expect(postSetting).toHaveBeenCalledOnce();
});
it.each([
  "The change was refused.",
  "Saved.",
  "",
])("preserves downstream literal error %j across locale updates", async (error) => {
  state.outcome = { ok: false, error };
  const { target, store } = await render("inference");
  Array.from(target.querySelectorAll("button"))
    .find((button) => button.textContent === "Save settings")!
    .click();
  await tick();
  await tick();
  await switchTo(store, "es");
  expect(target.querySelector("[role=alert]")?.textContent ?? "").toBe(error);
});
it("renders whole Notes guidance with a reorderable trusted code placeholder", async () => {
  const { target, store } = await render("notes");
  expect(target.textContent).toContain(
    "Run pnpm db:migrate after changing object fields.",
  );
  store.snapshot = {
    locale: "es",
    messages: {
      ...messages("es"),
      "template_sveltekit.page.migration_guidance":
        "Después de cambiar los campos, ejecuta {command}.",
    },
  };
  await tick();
  expect(target.textContent).toContain(
    "Después de cambiar los campos, ejecuta pnpm db:migrate.",
  );
  expect(target.querySelector("code")?.textContent).toBe("pnpm db:migrate");
  expect(target.textContent).toContain("Raw customer error");
});
