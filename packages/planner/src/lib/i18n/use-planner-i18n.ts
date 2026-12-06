import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  type PlannerDisplayMessage,
  renderPlannerMessage,
  translatePlannerStock,
} from './stock.js';
import {
  plannerFormatLocale,
  withPlannerMessageMembership,
} from './translate.js';
import './strings.js';
import './strings.captions.js';
import './strings.receipts.js';

/** The host's reactive request-local store, plus fixed planner metadata. */
export function usePlannerI18n() {
  const store = useI18n();
  const t = withPlannerMessageMembership(store.t, store.hasMessage);
  const formatLocale = () => plannerFormatLocale(store.locale);
  return {
    get locale() {
      return formatLocale();
    },
    t,
    hasMessage: store.hasMessage,
    message: (message?: PlannerDisplayMessage | null) =>
      renderPlannerMessage(message ?? '', t, formatLocale()),
    stock: (template?: PlannerDisplayMessage | null) =>
      translatePlannerStock(template ?? '', t, formatLocale()),
  };
}
