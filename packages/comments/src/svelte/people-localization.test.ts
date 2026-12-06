// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog as personasCatalog } from '../../../personas/src/i18n/catalog.js';
import DirectiveReviewQueue from '../../../personas/src/svelte/components/DirectiveReviewQueue.svelte';
import { messageCatalog as reactionsCatalog } from '../../../reactions/src/i18n/catalog.js';
import ReactionBar from '../../../reactions/src/svelte/ReactionBar.svelte';
import { messageCatalog as commentsCatalog } from '../i18n/catalog.js';
import Harness from './__tests__/people-locale-harness.svelte';
import ModerationQueue from './ModerationQueue.svelte';

const mounted: ReturnType<typeof mount>[] = [];
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      [commentsCatalog, personasCatalog, reactionsCatalog].flatMap((c) =>
        c.messages
          .filter((m) => m.locale === locale.split('-')[0])
          .map((m) => [m.key, m.template]),
      ),
    ),
  };
}
function render(panel: any, panelProps: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.append(target);
  const harness = mount(Harness, {
    target,
    props: { panel, panelProps, snapshot: snapshot('en-US') },
  });
  mounted.push(harness);
  flushSync();
  return {
    target,
    switchLocale(locale: string) {
      harness.switchLocale(snapshot(locale));
      flushSync();
    },
  };
}
afterEach(async () => {
  for (const component of mounted.splice(0)) await unmount(component);
  document.body.innerHTML = '';
});
const proposal = (status: string) => ({
  id: status,
  status,
  personaName: 'Host name',
  rationale: 'Host rationale',
  currentInstructions: 'Host current',
  proposedInstructions: 'Host proposed',
});
const comment = (status: string, reportCount?: number) => ({
  id: status,
  status,
  body: 'Host body',
  authorLabel: 'Host author',
  reportCount,
});
describe('people presentation regressions', () => {
  it('renders all directive statuses across locales and retains nonpending action locks', () => {
    const onApprove = vi.fn(),
      onReject = vi.fn();
    const view = render(DirectiveReviewQueue, {
      proposals: ['pending', 'approved', 'rejected', 'superseded'].map(
        proposal,
      ),
      onApprove,
      onReject,
    });
    for (const [locale, labels] of [
      ['en-US', ['Pending', 'Approved', 'Rejected', 'Superseded']],
      ['es-ES', ['Pendiente', 'Aprobado', 'Rechazado', 'Sustituida']],
      ['en-US', ['Pending', 'Approved', 'Rejected', 'Superseded']],
    ] as const) {
      view.switchLocale(locale);
      for (const label of labels)
        expect(view.target.textContent).toContain(label);
      expect(
        [...view.target.querySelectorAll('button')].map((b) => b.disabled),
      ).toEqual([false, false, true, true, true, true, true, true]);
      expect(
        [...view.target.querySelectorAll('textarea')].map((t) => t.disabled),
      ).toEqual([false, true, true, true]);
      expect(view.target.textContent).toContain('Host rationale');
      expect(view.target.querySelector('textarea')?.value).toBe(
        'Host proposed',
      );
    }
    view.target.querySelectorAll('button')[0].click();
    view.target.querySelectorAll('button')[1].click();
    expect(onApprove).toHaveBeenCalledWith('pending', undefined);
    expect(onReject).toHaveBeenCalledWith('pending');
  });
  it('retains the host busy lock on pending directives', () => {
    const onApprove = vi.fn(),
      onReject = vi.fn();
    const view = render(DirectiveReviewQueue, {
      proposals: [proposal('pending')],
      busy: true,
      onApprove,
      onReject,
    });
    for (const locale of ['en-US', 'es-ES', 'en-US']) {
      view.switchLocale(locale);
      expect(
        [...view.target.querySelectorAll('button')].every((b) => b.disabled),
      ).toBe(true);
      expect(view.target.querySelector('textarea')?.disabled).toBe(true);
      for (const button of view.target.querySelectorAll('button'))
        button.click();
    }
    expect(onApprove).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();
  });
  it('formats report counts while retaining numeric plurals and zero visibility', () => {
    const view = render(ModerationQueue, {
      comments: [
        comment('pending', 12345),
        comment('visible', 1),
        comment('hidden', 2),
        comment('deleted', 0),
      ],
    });
    for (const [locale, singular, plural] of [
      ['en-US', 'report', 'reports'],
      ['es-ES', 'denuncia', 'denuncias'],
      ['en-US', 'report', 'reports'],
    ]) {
      view.switchLocale(locale);
      const meta = [...view.target.querySelectorAll('small')].map(
        (n) => n.textContent,
      );
      expect(meta[0]).toContain(
        `${new Intl.NumberFormat(locale).format(12345)} ${plural}`,
      );
      expect(meta[1]).toContain(`1 ${singular}`);
      expect(meta[1]).not.toContain(`1 ${plural}`);
      expect(meta[2]).toContain(`2 ${plural}`);
      expect(meta[3]).not.toContain('0');
      expect(view.target.querySelector('button')).toBeNull();
    }
  });
  describe.each([
    'constructor',
    '__proto__',
    'toString',
    'future',
  ])('unknown host value %s', (unknown) => {
    it.each([
      'moderation',
      'reaction',
      'directive',
    ])('uses explicit translated %s fallback', (kind) => {
      const view =
        kind === 'moderation'
          ? render(ModerationQueue, { comments: [comment(unknown)] })
          : kind === 'reaction'
            ? render(ReactionBar, {
                reactions: [{ kind: unknown, count: 1, selected: false }],
                disabled: true,
                onChange: vi.fn(),
              })
            : render(DirectiveReviewQueue, { proposals: [proposal(unknown)] });
      for (const [locale, commentLabel, reactionLabel, directiveLabel] of [
        ['en-US', 'Unknown comment status', 'Reaction', 'Unknown'],
        [
          'es-ES',
          'Estado del comentario desconocido',
          'Reacción',
          'Desconocido',
        ],
        ['en-US', 'Unknown comment status', 'Reaction', 'Unknown'],
      ]) {
        view.switchLocale(locale);
        if (kind === 'moderation') {
          expect(view.target.querySelector('small')?.textContent).toBe(
            commentLabel,
          );
          expect(view.target.textContent).toContain('Host body');
        } else if (kind === 'reaction') {
          expect(view.target.querySelector('button')?.textContent?.trim()).toBe(
            `${reactionLabel} 1`,
          );
          expect(view.target.querySelector('button')?.disabled).toBe(true);
        } else {
          expect(
            view.target
              .querySelector('[data-smrt-part="meta"]')
              ?.textContent?.trim(),
          ).toBe(directiveLabel);
          expect(
            [...view.target.querySelectorAll('button')].every(
              (b) => b.disabled,
            ),
          ).toBe(true);
          expect(view.target.textContent).toContain('Host name');
        }
      }
    });
  });
  it('preserves all known moderation/reaction labels, callback values and busy locks', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onmoderate = vi.fn(() => pending),
      onChange = vi.fn(() => pending);
    const moderation = render(ModerationQueue, {
      comments: ['visible', 'hidden', 'pending', 'deleted'].map((s) =>
        comment(s),
      ),
      onmoderate,
    });
    const reaction = render(ReactionBar, {
      reactions: ['like', 'love', 'celebrate', 'insightful', 'support'].map(
        (kind) => ({ kind, count: 1, selected: false }),
      ),
      onChange,
    });
    for (const [locale, statuses, kinds] of [
      [
        'en-US',
        [
          'Status: visible',
          'Status: hidden',
          'Status: pending',
          'Status: deleted',
        ],
        ['Like', 'Love', 'Celebrate', 'Insightful', 'Support'],
      ],
      [
        'es-ES',
        [
          'Estado: visible',
          'Estado: oculto',
          'Estado: pendiente',
          'Estado: eliminado',
        ],
        ['Me gusta', 'Me encanta', 'Celebrar', 'Interesante', 'Apoyo'],
      ],
    ] as const) {
      moderation.switchLocale(locale);
      reaction.switchLocale(locale);
      expect(
        [...moderation.target.querySelectorAll('small')].map(
          (s) => s.textContent,
        ),
      ).toEqual(statuses);
      expect(
        [...reaction.target.querySelectorAll('button')].map((b) =>
          b.textContent?.trim(),
        ),
      ).toEqual(kinds.map((k) => `${k} 1`));
    }
    moderation.target.querySelector('button')?.click();
    reaction.target.querySelector('button')?.click();
    flushSync();
    expect(onmoderate).toHaveBeenCalledWith('visible', 'visible');
    expect(onChange).toHaveBeenCalledWith('like', true);
    expect(
      [...moderation.target.querySelectorAll('button')].every(
        (b) => b.disabled,
      ),
    ).toBe(true);
    expect(
      [...reaction.target.querySelectorAll('button')].every((b) => b.disabled),
    ).toBe(true);
    release();
    await pending;
    await Promise.resolve();
    flushSync();
    expect(
      [...moderation.target.querySelectorAll('button')].every(
        (b) => !b.disabled,
      ),
    ).toBe(true);
    expect(
      [...reaction.target.querySelectorAll('button')].every((b) => !b.disabled),
    ).toBe(true);
  });
});
