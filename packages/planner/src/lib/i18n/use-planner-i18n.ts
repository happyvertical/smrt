import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  type PlannerDisplayMessage,
  renderPlannerMessage,
  translatePlannerStock,
} from './stock.js';
import './strings.js';
import './strings.captions.js';
import './strings.receipts.js';

/** The host's reactive request-local store, plus fixed planner metadata. */
export function usePlannerI18n() {
  const store = useI18n();
  return {
    get locale() {
      return store.locale;
    },
    t: store.t,
    hasMessage: (key: string) => store.hasMessage(key),
    message: (message?: PlannerDisplayMessage | null) =>
      renderPlannerMessage(message ?? '', store.t, store.locale),
    stock: (template?: PlannerDisplayMessage | null) =>
      translatePlannerStock(template ?? '', store.t, store.locale),
  };
}
