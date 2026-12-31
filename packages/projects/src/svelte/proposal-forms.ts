import type {
  ProjectDecisionView,
  ProjectQuestionView,
} from './project-governance-types.js';

/**
 * One form an agent may propose values for. The person applies each proposal
 * and submits the form themselves.
 */
export interface ProjectProposalForm {
  /** WebMCP tool name. */
  name: string;
  /** What the agent reads. Never put record text (prompts, answers) here. */
  description: string;
  /** Stable form identity; the tool name when left out. */
  formId?: string;
  /** The record the form is about; the question or decision when left out. */
  subject?: { type: string; id: string };
}

/**
 * How a host names one kind of form. An object is shared by every record, so
 * the record's id is added to its name and form id. A function names each
 * record itself, and returns nothing for a record no agent may fill in.
 */
export type ProjectProposalForms<Record> =
  | ProjectProposalForm
  | ((record: Record) => ProjectProposalForm | undefined);

/** Which project forms agents may propose values for; none by default. */
export interface ProjectGovernanceWebMcp {
  /** The answer form of an open question. */
  answer?: ProjectProposalForms<ProjectQuestionView>;
  /** The outcome form of an open decision. */
  decide?: ProjectProposalForms<ProjectDecisionView>;
}

/** A form with every part settled and unique on its page. */
export type ResolvedProposalForm = Required<ProjectProposalForm>;

const recordKey = (kind: 'question' | 'decision', id: string) =>
  `${kind}:${id}`;

const forRecord = (form: ProjectProposalForm, id: string) => ({
  ...form,
  name: `${form.name}_${id.replace(/[^A-Za-z0-9_-]+/g, '_')}`,
  formId: `${form.formId ?? form.name}-${id}`,
});

/**
 * The proposal form of each open record, keyed by `question:<id>` or
 * `decision:<id>`. Two forms never share a name or a form id: a proposal must
 * not land on another record.
 */
export function resolveProposalForms(
  webmcp: ProjectGovernanceWebMcp | undefined,
  questions: readonly ProjectQuestionView[],
  decisions: readonly ProjectDecisionView[],
): Map<string, ResolvedProposalForm> {
  const forms: {
    key: string;
    id: string;
    subject: { type: string; id: string };
    form: ProjectProposalForm;
  }[] = [];
  const collect = <R extends ProjectQuestionView | ProjectDecisionView>(
    kind: 'question' | 'decision',
    records: readonly R[],
    option: ProjectProposalForms<R> | undefined,
  ) => {
    if (!option) return;
    for (const record of records) {
      if (record.status !== 'open' || !record.canResolve) continue;
      const { id } = record;
      const form =
        typeof option === 'function' ? option(record) : forRecord(option, id);
      if (!form) continue;
      forms.push({
        key: recordKey(kind, id),
        id,
        subject: { type: `project_${kind}`, id },
        form,
      });
    }
  };
  collect('question', questions, webmcp?.answer);
  collect('decision', decisions, webmcp?.decide);

  const shared = (read: (form: ProjectProposalForm) => string) => {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const { form } of forms) {
      const value = read(form);
      (seen.has(value) ? twice : seen).add(value);
    }
    return twice;
  };
  const formIdOf = (form: ProjectProposalForm) => form.formId ?? form.name;
  const sharedNames = shared((form) => form.name);
  const sharedIds = shared(formIdOf);
  return new Map(
    forms.map(({ key, id, subject, form }) => {
      // By record, not by position: a name must not move to another record
      // when one of them is answered.
      const own = forRecord(form, `${key.split(':')[0]}-${id}`);
      return [
        key,
        {
          name: sharedNames.has(form.name) ? own.name : form.name,
          formId: sharedIds.has(formIdOf(form)) ? own.formId : formIdOf(form),
          description: `${form.description} The person reviews, applies and submits it.`,
          subject: form.subject ?? subject,
        },
      ];
    }),
  );
}
