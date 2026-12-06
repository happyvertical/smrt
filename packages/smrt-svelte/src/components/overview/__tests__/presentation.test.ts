import { describe, expect, it } from 'vitest';
import { widgetText } from '../presentation.js';

describe('widget presentation key compatibility', () => {
  it('uses explicit translations, preserves authored fallback and supports existing key-valued labels', () => {
    const messages: Record<string, string> = {
      'app.widget.label': 'Ventas',
      'ui.legacy.label': 'Estilo',
    };
    const t = (key: string) => messages[key] ?? key;
    expect(widgetText(t, 'Sales', 'app.widget.label')).toBe('Ventas');
    expect(widgetText(t, 'Sales', 'app.widget.missing')).toBe('Sales');
    expect(widgetText(t, 'ui.legacy.label')).toBe('Estilo');
    expect(widgetText(t, 'User supplied title')).toBe('User supplied title');
  });
});
