// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { spanishCatalog } from '../i18n/catalog.es.js';
import Orders from '../routes/previews/assistant-dock/+page.svelte';
import Listening from '../routes/previews/listening-mode/+page.svelte';
import LocalizationFixture from './components/assistant/__tests__/LocalizationFixture.svelte';

const messages = Object.fromEntries(
  spanishCatalog.messages.map(({ key, template }) => [key, template]),
);
const projectReply =
  'I can mark the project ready. Review the change before I apply it.';

// JSDOM lacks these platform APIs. Geometry and media behavior are exercised
// by the real-browser proof; these tests exercise the actual demo transports.
beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterAll(() => vi.unstubAllGlobals());

async function sendDisplayedCommand(content: string) {
  const input = await screen.findByRole('textbox', {
    name: messages['chat.assistant_composer.message_label'],
  });
  await vi.waitFor(() => expect(input).toBeEnabled());
  await userEvent.type(input, content);
  await userEvent.click(
    screen.getByRole('button', {
      name: messages['chat.assistant_composer.send'],
      exact: true,
    }),
  );
}

describe('Spanish instructions preserve executable demo command literals', () => {
  it('copies the displayed order instruction into the real demo and confirms its proposal', async () => {
    const { container } = render(LocalizationFixture, {
      props: { view: Orders, snapshot: { locale: 'es', messages } },
    });
    const instruction = container.querySelector('header code')?.textContent;
    if (!instruction) throw new Error('Missing displayed order instruction');
    await screen.findByRole('textbox', {
      name: messages['chat.assistant_composer.message_label'],
    });
    await sendDisplayedCommand(instruction);
    const row = screen.getByRole('row', { name: /order-2/ });
    expect(row).toHaveTextContent('pending');
    await userEvent.click(
      await screen.findByRole('button', {
        name: messages['chat.tool_call_display.confirm'],
        exact: true,
      }),
    );
    await vi.waitFor(() => expect(row).toHaveTextContent('shipped'));
  });

  it('follows the quoted Spanish listening instructions through the actual demo transport', async () => {
    const { container } = render(LocalizationFixture, {
      props: { view: Listening, snapshot: { locale: 'es', messages } },
    });
    const instructions = container.querySelector('main > p')?.textContent ?? '';
    // Extract the displayed quotation, never duplicate the demo's matcher.
    const command = instructions.split('«')[1]?.split('»')[0];
    if (!command) throw new Error('Missing quoted listening instruction');
    await userEvent.click(
      screen.getByRole('checkbox', {
        name: messages['chat.page.hide_conversation_history'],
      }),
    );
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Open listening assistant',
        exact: true,
      }),
    );
    await sendDisplayedCommand(command);
    await screen.findByText(projectReply);
  });

  it('follows the actual Spanish fallback reply after an unsupported listening request', async () => {
    render(LocalizationFixture, {
      props: { view: Listening, snapshot: { locale: 'es', messages } },
    });
    await userEvent.click(
      screen.getByRole('checkbox', {
        name: messages['chat.page.hide_conversation_history'],
      }),
    );
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Open listening assistant',
        exact: true,
      }),
    );
    await sendDisplayedCommand('Unrecognized preview request');
    const fallback = await screen.findByText(
      messages['chat.page.try_saying_mark_the_project_ready'],
      { exact: true },
    );
    const displayed = fallback.textContent ?? '';
    const command = displayed.slice(displayed.indexOf(':') + 1).trim();
    expect(command).toBeTruthy();
    await sendDisplayedCommand(command);
    await screen.findByText(projectReply);
  });
});
