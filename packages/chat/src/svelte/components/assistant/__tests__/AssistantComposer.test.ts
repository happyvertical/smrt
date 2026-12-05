// @vitest-environment jsdom
/**
 * Component-level coverage for AssistantComposer (#2904 review finding 4).
 *
 * Before this fix, `handleSend` cleared `content`/`stagedAttachments`
 * synchronously before `onsend`'s promise settled, so a transport failure
 * discarded the user's typed message with no visible error.
 */
import {
  expectNoA11yViolations,
  fireEvent,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { describe, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../../i18n/catalog.js';
import AssistantComposer from '../AssistantComposer.svelte';
import Fixture from './LocalizationFixture.svelte';

function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('file input not found');
  return input;
}

const png = (name = 'photo.png') =>
  new File(['data'], name, { type: 'image/png' });

describe('AssistantComposer', () => {
  it('omits attachment controls and drop handling when upload is unsupported', async () => {
    const onsend = vi.fn().mockResolvedValue(undefined);
    const { container } = render(AssistantComposer, { props: { onsend } });

    expect(
      screen.queryByRole('button', { name: /Attach files/i }),
    ).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();

    const root = container.querySelector(
      '[data-smrt-component="AssistantComposer"]',
    );
    if (!root) throw new Error('composer root not found');
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [png()] },
    });
    await fireEvent(root, drop);
    expect(drop.defaultPrevented).toBe(false);

    await userEvent.type(screen.getByLabelText('Message'), 'plain text');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onsend).toHaveBeenCalledWith('plain text', []);
  });

  it('cancels supported drops while disabled or while an upload is pending', async () => {
    let finishUpload!: (value: []) => void;
    const pendingUpload = new Promise<[]>((resolve) => {
      finishUpload = resolve;
    });
    const onupload = vi.fn(() => pendingUpload);
    const { container, rerender } = render(AssistantComposer, {
      props: { onsend: vi.fn(), onupload, disabled: true },
    });
    const root = container.querySelector(
      '[data-smrt-component="AssistantComposer"]',
    );
    if (!root) throw new Error('composer root not found');
    const drop = () => {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', {
        value: { files: [png()] },
      });
      return event;
    };

    const disabledDrop = drop();
    await fireEvent(root, disabledDrop);
    expect(disabledDrop.defaultPrevented).toBe(true);
    expect(onupload).not.toHaveBeenCalled();

    await rerender({ onsend: vi.fn(), onupload, disabled: false });
    const firstDrop = drop();
    void fireEvent(root, firstDrop);
    expect(firstDrop.defaultPrevented).toBe(true);
    expect(onupload).toHaveBeenCalledTimes(1);

    const busyDrop = drop();
    await fireEvent(root, busyDrop);
    expect(busyDrop.defaultPrevented).toBe(true);
    expect(onupload).toHaveBeenCalledTimes(1);
    finishUpload([]);
    await pendingUpload;
  });

  it('keeps the draft and shows an inline error when onsend rejects', async () => {
    const onsend = vi.fn().mockRejectedValue(new Error('network down'));
    const onupload = vi.fn();

    render(AssistantComposer, { props: { onsend, onupload } });

    const textarea = screen.getByLabelText('Message');
    await userEvent.type(textarea, 'hello there');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(onsend).toHaveBeenCalledWith('hello there', []);
    // The draft text must still be in the textarea — not cleared.
    expect(textarea).toHaveValue('hello there');
    expect(
      await screen.findByText(/Could not send: network down/i),
    ).toBeInTheDocument();
  });

  it('clears the draft only after onsend resolves successfully', async () => {
    const onsend = vi.fn().mockResolvedValue(undefined);
    const onupload = vi.fn();

    render(AssistantComposer, { props: { onsend, onupload } });

    const textarea = screen.getByLabelText('Message');
    await userEvent.type(textarea, 'hi');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(onsend).toHaveBeenCalledWith('hi', []);
    expect(textarea).toHaveValue('');
    expect(screen.queryByText(/Could not send/i)).not.toBeInTheDocument();
  });

  // Cycle-2 third final: a rejecting onupload previously had no catch
  // anywhere in handleFileChange, so the chip row never updated and no
  // error appeared — the rejection escaped as an unhandled promise
  // rejection from the DOM change event instead.
  it('shows an inline error and keeps existing chips when onupload rejects', async () => {
    const onsend = vi.fn();
    const onupload = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'att-1', name: 'existing.png' }])
      .mockRejectedValueOnce(new Error('no writeEndpoint configured'));

    const { container } = render(AssistantComposer, {
      props: { onsend, onupload },
    });

    // First upload succeeds and stages a chip.
    await userEvent.upload(fileInput(container), png('existing.png'));
    expect(await screen.findByText('existing.png')).toBeInTheDocument();

    // Second upload rejects: the existing chip must remain, and the
    // rejection must show as an inline error.
    await userEvent.upload(fileInput(container), png('second.png'));

    expect(
      await screen.findByText(
        /Could not attach file: no writeEndpoint configured/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('existing.png')).toBeInTheDocument();
    expect(screen.queryByText('second.png')).not.toBeInTheDocument();
  });

  // Cycle-3 second final finding 2: the hidden file input had no accessible
  // name (the visually-hidden `clip: rect(0 0 0 0)` styling keeps it in the
  // a11y tree, unlike ../shared/FileUpload.svelte's wrapping visible label).
  it('is axe-clean', async () => {
    const { container } = render(AssistantComposer, {
      props: { onsend: vi.fn(), onupload: vi.fn() },
    });
    await expectNoA11yViolations(container);
  });
});

it('keeps true host send, file and drop errors literal inside localized outer captions', async () => {
  const keyLike = 'chat.assistant_composer.attach_files';
  const messages = Object.fromEntries(
    messageCatalog.messages
      .filter((entry) => entry.locale === 'es')
      .map((entry) => [entry.key, entry.template]),
  );
  const onsend = vi.fn().mockRejectedValue(new Error(keyLike));
  const onupload = vi.fn().mockRejectedValue(new Error(keyLike));
  const { container } = render(Fixture, {
    props: {
      view: AssistantComposer,
      viewProps: { onsend, onupload },
      snapshot: { locale: 'es', messages },
    },
  });
  await userEvent.type(screen.getByLabelText('Mensaje'), 'Raw draft');
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }));
  expect(
    await screen.findByText(
      messages['chat.assistant_composer.send_error'].replace(
        '{message}',
        keyLike,
      ),
    ),
  ).toBeInTheDocument();
  await userEvent.upload(fileInput(container), png('Literal.png'));
  expect(
    await screen.findByText(
      messages['chat.assistant_composer.upload_error'].replace(
        '{message}',
        keyLike,
      ),
    ),
  ).toBeInTheDocument();
  const root = container.querySelector(
    '[data-smrt-component="AssistantComposer"]',
  )!;
  const drop = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(drop, 'dataTransfer', {
    value: { files: [png('Dropped.png')] },
  });
  await fireEvent(root, drop);
  expect(onupload).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Mensaje')).toHaveValue('Raw draft');
  expect(
    screen.getByText(
      messages['chat.assistant_composer.upload_error'].replace(
        '{message}',
        keyLike,
      ),
    ),
  ).toBeInTheDocument();
});
