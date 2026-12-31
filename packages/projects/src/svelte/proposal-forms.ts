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

/** An id as part of a tool name. Different ids never read the same. */
const inName = (id: string) =>
  id.replace(
    /[^A-Za-z0-9-]/gu,
    (character) => `_${character.codePointAt(0)?.toString(16)}_`,
  );

/**
 * The host's value, unless it reads like one generated for another record: that
 * record may leave the page, and its name must not pass to this one.
 */
const unlessForeign = (
  value: string,
  separator: '_' | '-',
  kind: 'question' | 'decision',
  id: string,
  own: string,
) => {
  const generated = value.match(
    new RegExp(`${separator}((?:question|decision)-.*)$`, 's'),
  );
  return !generated || generated[1] === `${kind}-${id}` ? value : own;
};

/** One way to name a record's form, and a longer one that names the record. */
interface Candidate {
  key: string;
  plain: string;
  own: string;
}

/**
 * Gives every record a value no other record has. Those that share one take
 * their own, until nothing is shared, so the order of the records never
 * matters. A record that cannot get one of its own is left out.
 */
function unique(candidates: readonly Candidate[]): Map<string, string> {
  const values = new Map(candidates.map(({ key, plain }) => [key, plain]));
  const own = new Map(
    candidates.map((candidate) => [candidate.key, candidate]),
  );
  for (;;) {
    const holders = new Map<string, string[]>();
    for (const [key, value] of values) {
      holders.set(value, [...(holders.get(value) ?? []), key]);
    }
    const shared = [...holders.values()].filter((keys) => keys.length > 1);
    if (!shared.length) return values;
    for (const keys of shared) {
      const plain = keys.filter((key) => values.get(key) !== own.get(key)?.own);
      for (const key of plain) values.set(key, own.get(key)?.own ?? '');
      if (!plain.length) for (const key of keys) values.delete(key);
    }
  }
}

/**
 * The proposal form of each open record, keyed by `question:<id>` or
 * `decision:<id>`. Two forms never share a name or a form id: a proposal must
 * not land on another record. Closed records keep their names taken, so
 * answering one does not rename the others.
 */
export function resolveProposalForms(
  webmcp: ProjectGovernanceWebMcp | undefined,
  questions: readonly ProjectQuestionView[],
  decisions: readonly ProjectDecisionView[],
): Map<string, ResolvedProposalForm> {
  const forms: {
    key: string;
    open: boolean;
    form: ProjectProposalForm;
    subject: { type: string; id: string };
    name: Candidate;
    formId: Candidate;
  }[] = [];
  const collect = <R extends ProjectQuestionView | ProjectDecisionView>(
    kind: 'question' | 'decision',
    records: readonly R[],
    option: ProjectProposalForms<R> | undefined,
  ) => {
    if (!option) return;
    for (const record of records) {
      const { id } = record;
      const each = typeof option === 'function';
      const form = each ? option(record) : option;
      if (!form) continue;
      const key = recordKey(kind, id);
      const formId = form.formId ?? form.name;
      const ownName = `${form.name}_${kind}-${inName(id)}`;
      const ownFormId = `${formId}-${kind}-${id}`;
      forms.push({
        key,
        open: record.status === 'open' && Boolean(record.canResolve),
        form,
        subject: form.subject ?? { type: `project_${kind}`, id },
        name: {
          key,
          plain: each
            ? unlessForeign(form.name, '_', kind, inName(id), ownName)
            : `${form.name}_${inName(id)}`,
          own: ownName,
        },
        formId: {
          key,
          plain: each
            ? unlessForeign(formId, '-', kind, id, ownFormId)
            : `${formId}-${id}`,
          own: ownFormId,
        },
      });
    }
  };
  collect('question', questions, webmcp?.answer);
  collect('decision', decisions, webmcp?.decide);

  const names = unique(forms.map(({ name }) => name));
  const formIds = unique(forms.map(({ formId }) => formId));
  const resolved = new Map<string, ResolvedProposalForm>();
  for (const { key, open, form, subject } of forms) {
    const name = names.get(key);
    const formId = formIds.get(key);
    if (!open || !name || !formId) continue;
    resolved.set(key, {
      name,
      formId,
      description: `${form.description} The person reviews, applies and submits it.`,
      subject,
    });
  }
  return resolved;
}
