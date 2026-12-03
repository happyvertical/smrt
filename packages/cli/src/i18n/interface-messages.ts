/** Human chrome for the opt-in Kitchen MCP capability probe, not CLI output. */
export const interfaceEnglishMessages = {
  'cli.probe.title': 'SMRT Kitchen capability check',
  'cli.probe.rendered': 'Local MCP App resource rendered.',
  'cli.probe.continue':
    'This capability check does not edit your plan. Continue using the Kitchen tools in chat.',
} as const;

export const interfaceSpanishMessages: Record<
  keyof typeof interfaceEnglishMessages,
  string
> = {
  'cli.probe.title': 'Comprobación de capacidad de SMRT Kitchen',
  'cli.probe.rendered': 'Se ha mostrado el recurso local de la aplicación MCP.',
  'cli.probe.continue':
    'Esta comprobación de capacidad no modifica tu plan. Sigue usando las herramientas de Kitchen en el chat.',
};
