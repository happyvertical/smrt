import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';

describe('Input and Textarea dictation SSR', () => {
  it('renders Input and Textarea cleanly in SSR both with and without dictation', async () => {
    const server = await createServer({
      appType: 'custom',
      configFile: false,
      logLevel: 'silent',
      plugins: [svelte()],
      server: { middlewareMode: true },
    });
    try {
      const [{ default: Input }, { default: Textarea }, { render }] =
        await Promise.all([
          server.ssrLoadModule('/src/components/forms/Input.svelte'),
          server.ssrLoadModule('/src/components/forms/Textarea.svelte'),
          server.ssrLoadModule('svelte/server'),
        ]);

      const plainInput = render(Input, {
        props: { id: 'plain-in', 'aria-label': 'Plain' },
      });
      expect(plainInput.body).toContain('data-smrt-component="Input"');
      expect(plainInput.body).not.toContain('DictationStatus');

      const dictatedInput = render(Input, {
        props: {
          id: 'voice-in',
          'aria-label': 'Voice',
          dictation: { transcribeUrl: '/api/transcribe' },
        },
      });
      expect(dictatedInput.body).toContain('data-smrt-component="Input"');
      expect(dictatedInput.body).toContain('data-smrt-part="input"');
      expect(dictatedInput.body).toContain(
        'data-smrt-component="DictationStatus"',
      );
      expect(dictatedInput.body).toContain('Speak instead of typing');

      const dictatedTextarea = render(Textarea, {
        props: {
          id: 'voice-ta',
          'aria-label': 'Notes',
          dictation: true,
        },
      });
      expect(dictatedTextarea.body).toContain('data-smrt-component="Textarea"');
      expect(dictatedTextarea.body).toContain('data-smrt-part="input"');
      expect(dictatedTextarea.body).toContain(
        'data-smrt-component="DictationStatus"',
      );
      expect(dictatedTextarea.body).toContain('Speak instead of typing');
    } finally {
      await server.close();
    }
  });
});
