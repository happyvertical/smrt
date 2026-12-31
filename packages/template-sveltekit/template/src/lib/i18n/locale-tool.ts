import { registerWebMcpBespokeTool } from '@happyvertical/smrt-web/webmcp';

/** Root-owned browser preference tool; native form and tool use the identical cookie endpoint. */
export function registerLocaleTool(
  navigate: (location: string) => Promise<unknown>,
  request: typeof fetch = fetch,
) {
  return registerWebMcpBespokeTool(
    {
      name: 'languages_locale_set',
      description:
        'Set the active browser interface language to an enabled locale and refresh the current page.',
      inputSchema: {
        type: 'object',
        properties: {
          locale: { type: 'string', minLength: 1, maxLength: 100 },
        },
        required: ['locale'],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      execute: async (args) => {
        const response = await request('/language', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(args),
        });
        if (!response.ok)
          throw new Error('Unable to change interface language');
        const result = (await response.json()) as {
          locale: string;
          location: string;
        };
        await navigate(result.location);
        return JSON.stringify({ locale: result.locale });
      },
    },
    { effects: ['write'] },
  );
}
