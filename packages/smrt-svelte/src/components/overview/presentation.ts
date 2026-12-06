import type { OverviewWidget, WidgetDefinition } from './types.js';

/** Resolve explicit presentation keys while preserving authored/plain fallbacks. */
export function widgetText(
  translate: (key: string) => string,
  fallback: string,
  key?: string,
): string {
  const lookup = key ?? fallback;
  const text = translate(lookup);
  return text === lookup ? fallback : text;
}

export function overviewTitleVariables(
  widget: OverviewWidget,
  translate: (key: string) => string,
): Record<string, string | number> {
  const variables = { ...widget.titleVariables };
  const modelKey = variables.modelKey;
  if (typeof modelKey === 'string') {
    const model = translate(modelKey);
    if (model !== modelKey) variables.model = model;
  }
  return variables;
}

/** Resolve the heading shared by the grid and assistant descriptions. */
export function resolveOverviewWidgetTitle(
  widget: OverviewWidget,
  definition: Pick<WidgetDefinition, 'title' | 'titleKey'> | undefined,
  translate: (key: string) => string,
): string {
  if (widget.titleKey) {
    const template = translate(widget.titleKey);
    if (template && template !== widget.titleKey) {
      const variables = overviewTitleVariables(widget, translate);
      const title = template.replace(/\{([^{}]+)\}/g, (_, rawKey: string) => {
        const key = rawKey.trim();
        return Object.hasOwn(variables, key) ? String(variables[key]) : '';
      });
      if (title) return title;
    }
  }
  const custom = widget.options.title;
  if (typeof custom === 'string' && custom.trim()) return custom;
  return definition
    ? widgetText(translate, definition.title, definition.titleKey)
    : widget.type;
}
