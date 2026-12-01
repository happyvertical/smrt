import { getMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { describe, expect, it } from 'vitest';
import { messageCatalog } from './catalog.js';
import { spanishMessages } from './spanish.js';

describe('users management server catalog', () => {
  it('registers every management/validation/accessible-name key before rendering components', () => {
    const english = messageCatalog.messages.filter(
      (entry) => entry.locale === 'en',
    );
    const supported = english.filter((entry) =>
      /users\.(management|user_form|user_list|invite_user_modal)\./.test(
        entry.key,
      ),
    );
    expect(supported.length).toBeGreaterThan(25);
    for (const entry of supported) {
      expect(spanishMessages[entry.key], entry.key).toBeTruthy();
      expect(getMessagePlaceholders(spanishMessages[entry.key])).toEqual(
        getMessagePlaceholders(entry.template),
      );
    }
    expect(messageCatalog.packageName).toBe('@happyvertical/smrt-users');
    expect(spanishMessages['users.auth.sign_in']).toBeUndefined();
  });
});
