/** Stock browser copy for the Kitchen MCP capability probe and Planner widget. */
export const interfaceEnglishMessages = {
  'cli.kitchen_planner.reload_failed':
    'The new Planner UI could not reload. Reopen this app tab to use it.',
  'cli.probe.title': 'smrt Kitchen capability check',
  'cli.probe.rendered': 'Local MCP App resource rendered.',
  'cli.probe.continue':
    'This capability check does not edit your plan. Continue using the Kitchen tools in chat.',
} as const;

export const interfaceSpanishMessages: Record<
  keyof typeof interfaceEnglishMessages,
  string
> = {
  'cli.kitchen_planner.reload_failed':
    'No se pudo recargar la nueva interfaz de Planner. Vuelve a abrir esta pestaña para usarla.',
  'cli.probe.title': 'Comprobación de capacidad de smrt Kitchen',
  'cli.probe.rendered': 'Se ha mostrado el recurso local de la aplicación MCP.',
  'cli.probe.continue':
    'Esta comprobación de capacidad no modifica tu plan. Sigue usando las herramientas de Kitchen en el chat.',
};
