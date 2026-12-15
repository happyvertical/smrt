/** Recognize explicit command forms in the shell's shipped languages. This is
 * a bounded guard for no-receipt replies, not authorization or intent inference. */
type RequestLanguage = 'en' | 'es';

const EN_ACTION =
  '(?:add|create|insert|edit|update|change|delete|remove|save|post|rename|replace)';
const ES_ACTION =
  '(?:agrega(?:r)?|anade|anadir|crea(?:r)?|inserta(?:r)?|edita(?:r)?|actualiza(?:r)?|cambia(?:r)?|elimina(?:r)?|borra(?:r)?|guarda(?:r)?|registra(?:r)?|modifica(?:r)?|renombra(?:r)?|quita(?:r)?|reemplaza(?:r)?)';
const DIRECT_EN = new RegExp(
  `(?:^|\\bplease[\\s,]+|^\\s*(?:(?:can|could|would|will) you(?: please)?|i (?:want|need|would like) you to)\\s+)${EN_ACTION}\\b`,
);
const DIRECT_ES = new RegExp(
  `(?:^|\\bpor favor[\\s,]+|^\\s*(?:puedes|podrias|puede|podria|quiero que)\\s+)${ES_ACTION}\\b`,
);

const EN_COMPLETED =
  '(?:added|created|inserted|edited|updated|changed|deleted|removed|saved|posted|renamed|replaced)';
const ES_COMPLETED =
  '(?:agreg|anad|cre|insert|edit|actualiz|cambi|elimin|borr|guard|registr|modific|renombr|quit|reemplaz)';
const CLAIM_EN = new RegExp(
  `(?:^|[.!?]\\s+|\\n)\\s*(?:(?:i(?: have|'ve)?|we(?: have|'ve)?) (?:successfully )?${EN_COMPLETED} (?:a|an|the|your|this|that)\\b|(?:a|an|the|your|this|that) [^.!?\\n]{1,80}? (?:was|has been) (?:successfully )?${EN_COMPLETED}\\b)`,
);
const CLAIM_ES = new RegExp(
  `(?:^|[.!?]\\s+|\\n)\\s*(?:(?:yo )?(?:he ${ES_COMPLETED}(?:ado|ido)|${ES_COMPLETED}(?:e|i)) (?:un|una|el|la|tu|su)\\b|(?:un|una|el|la|tu|su) [^.!?\\n]{1,80}? se ${ES_COMPLETED}(?:o|io)\\b)`,
);

function fold(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

function unquoted(value: string) {
  return fold(value.trim()).replace(
    /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`]*`|"[^"]*"|“[^”]*”|«[^»]*»|^\s*>[^\n]*/gm,
    ' ',
  );
}

export function completedWriteClaim(answer: string): RequestLanguage | null {
  const prose = unquoted(answer);
  if (CLAIM_ES.test(prose)) return 'es';
  return CLAIM_EN.test(prose) ? 'en' : null;
}

export function directMutationLanguage(text: string): RequestLanguage | null {
  // A quoted or code-scoped command is an example, not a request to run it.
  const prompt = unquoted(text);
  if (
    /^(?:how\b|what\b|which\b|why\b|show me how\b|explain\b|[¿]?como\b|[¿]?que\b|explica\b)/.test(
      prompt,
    )
  )
    return null;
  if (DIRECT_ES.test(prompt.replace(/^¿/, ''))) return 'es';
  return DIRECT_EN.test(prompt) ? 'en' : null;
}

/** An unconfirmed command can get a clarification, never an affirmative
 * completion. Drop any prose before the final standalone question. */
export function noWriteAnswer(
  language: RequestLanguage,
  answer: string,
  needsRecordDetail = false,
) {
  const question =
    answer.length <= 4_000
      ? answer.trim().match(/(?:^|[.!?]\s+|\n)([^.!?\n]+\?)$/)?.[1]
      : undefined;
  if (question && question.length <= 360) {
    const start = fold(question.trim()).replace(/^¿/, '');
    const clarification =
      language === 'es'
        ? /^(?:cual(?:es)?|que|quien|donde|cuando|como|podrias|puedes|prefieres|te refieres)\b/
        : /^(?:which|what|who|where|when|how|could you|can you|would you|do you mean)\b/;
    if (clarification.test(start)) return question.trim();
  }
  if (language === 'es')
    return needsRecordDetail
      ? 'No se confirmó ningún cambio en los registros. ¿Cuál es el nombre exacto del registro u otro dato que lo distinga?'
      : 'No se confirmó ningún cambio en los registros.';
  return needsRecordDetail
    ? 'No record change was confirmed. What is the exact record name or another detail that identifies it?'
    : 'No record change was confirmed.';
}
