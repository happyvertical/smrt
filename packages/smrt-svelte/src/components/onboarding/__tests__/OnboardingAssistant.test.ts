import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@happyvertical/smrt-chat/svelte', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  AssistantDock: (
    await import('../../cookbook/__tests__/assistant-fixture.svelte')
  ).default,
}));

import OnboardingAssistant from '../OnboardingAssistant.svelte';

describe('tool-derived assistant introduction', () => {
  it('uses cookbook words and only offered actions when connected', () => {
    render(OnboardingAssistant, {
      props: {
        transport: { sendMessage: vi.fn() },
        registry: createDataSurfaceRegistry(),
        toolPresentation: 'generic',
        introduction: {
          lists: ['Customers', 'Classes'],
          actions: ['read', 'customize', 'imaginary'],
          configured: true,
        },
      },
    });
    expect(
      screen.getByText('I can help you work with Customers, Classes.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Ask me to find what you need.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('assistant-dock')).toHaveAttribute(
      'data-tool-presentation',
      'generic',
    );
    expect(
      screen.queryByText(
        /Profile|imaginary|Available actions|request deletion|approval/,
      ),
    ).not.toBeInTheDocument();
  });
  it('keeps the introduction short and only describes supported help', () => {
    render(OnboardingAssistant, {
      props: {
        transport: { sendMessage: vi.fn() },
        registry: createDataSurfaceRegistry(),
        introduction: {
          lists: ['Classes', 'Members', 'Shop', 'Accounts', 'Journals'],
          actions: ['read', 'create', 'delete'],
          configured: true,
        },
      },
    });
    expect(
      screen.getByText('I can help you work with Classes, Members, Shop.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Ask me to find things or add something new.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Accounts|Journals|approval|deletion|records/),
    ).not.toBeInTheDocument();
  });
  it('says under the composer when the AI cannot change the app, and follows a new choice', async () => {
    const introduction = { lists: [], actions: [], configured: true };
    const props = {
      transport: { sendMessage: vi.fn() } as never,
      registry: createDataSurfaceRegistry(),
    };
    const { rerender } = render(OnboardingAssistant, {
      props: { ...props, introduction: { ...introduction, textOnly: true } },
    });
    const line = screen.getByText(/can't make changes in the app/);
    expect(
      screen.getByTestId('assistant-dock').compareDocumentPosition(line) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Choose another AI' }),
    ).toHaveAttribute('href', '/settings#connect-ai');
    await rerender({ ...props, introduction });
    expect(screen.queryByText(/can't make changes in the app/)).toBeNull();
    await rerender({
      ...props,
      introduction: { ...introduction, configured: false },
    });
    expect(screen.queryByTestId('assistant-dock')).toBeNull();
    expect(screen.getByRole('status')).toHaveAttribute(
      'data-reason',
      'unconfigured',
    );
    await rerender({ ...props, introduction });
    expect(screen.getByTestId('assistant-dock')).toBeInTheDocument();
  });
  it('uses the shared unconfigured notice without a greeting, composer or transport work', () => {
    const sendMessage = vi.fn();
    const listThreads = vi.fn();
    render(OnboardingAssistant, {
      props: {
        transport: { sendMessage, listThreads },
        registry: createDataSurfaceRegistry(),
        introduction: {
          lists: ['Members'],
          actions: ['create'],
          configured: false,
        },
      },
    });
    expect(screen.getByRole('status')).toHaveAttribute(
      'data-reason',
      'unconfigured',
    );
    expect(
      screen.getByRole('link', { name: 'Connect an AI to chat' }),
    ).toHaveAttribute('href', '/settings');
    expect(
      screen.queryByText(/I can help|Available actions/),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('assistant-dock')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(listThreads).not.toHaveBeenCalled();
  });
  it('says the Mac’s own AI went away, not that none was set up', () => {
    render(OnboardingAssistant, {
      props: {
        transport: { sendMessage: vi.fn() },
        registry: createDataSurfaceRegistry(),
        introduction: {
          lists: [],
          actions: [],
          configured: false,
          unavailable: 'built-in',
        },
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      "You chose this Mac's built-in AI, but it isn't available right now.",
    );
    expect(screen.getByRole('link', { name: 'Connect AI' })).toHaveAttribute(
      'href',
      '/settings',
    );
    expect(screen.queryByTestId('assistant-dock')).not.toBeInTheDocument();
  });
  it('passes a host speech source to the dock and defaults to none', () => {
    const props = {
      transport: { sendMessage: vi.fn() },
      registry: createDataSurfaceRegistry(),
    };
    const first = render(OnboardingAssistant, {
      props: { ...props, dictation: vi.fn() },
    });
    expect(screen.getByTestId('assistant-dock')).toHaveAttribute(
      'data-dictation',
      'source',
    );
    first.unmount();
    render(OnboardingAssistant, { props });
    expect(screen.getByTestId('assistant-dock')).toHaveAttribute(
      'data-dictation',
      'none',
    );
  });
});
