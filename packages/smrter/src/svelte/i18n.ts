import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'smrter.interface.daily_log_heading': 'Daily Log ({windowKey})',
  'smrter.interface.status_green': 'Healthy',
  'smrter.interface.status_attention': 'Needs attention',
  'smrter.interface.status_degraded': 'Degraded',
  'smrter.interface.metrics_summary':
    '{runs} runs · {calls} calls · {tokens} tokens · {outcomes} outcomes',
  'smrter.interface.waiting_approvals': '{count} pending approvals',
  'smrter.interface.open_questions': '{count} open questions',
  'smrter.interface.open_triage_items': '{count} open triage items',
  'smrter.interface.evidence_section': 'Permitted Evidence',
  'smrter.interface.no_permitted_evidence':
    'No permitted evidence references for this window.',
  'smrter.interface.triage_section': 'Triage Findings',
  'smrter.interface.triage_rung_badge': 'Rung {rung} · {category}',
  'smrter.interface.triage_occurrences': '{count} occurrences',
  'smrter.interface.questions_section': 'Pending Questions',
  'smrter.interface.open_in_attention': 'Open in Attention',
  'smrter.interface.retrieval_gaps_heading': 'Retrieval gaps recorded',
  'smrter.interface.stale_reference': 'Stale revision',
});
