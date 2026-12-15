/** Recognize explicit command forms in the shell's shipped languages. This is
 * a bounded guard for no-receipt replies, not authorization or intent inference. */
export type RequestLanguage = 'en' | 'es';

const EN_ACTION =
  '(?:add(?!\\s+up\\b)|create|insert|edit|update|change(?!\\s+in\\b)|delete|remove|save|post(?![-‐‑])|rename|replace)';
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
function atSentenceStart(pattern: string) {
  return new RegExp(`(?:^|[.!?]\\s+|\\n)\\s*(?:${pattern})`);
}

const EN_OBJECT = '(?:a|an|the|your|this|that)';
const ES_OBJECT = '(?:un|una|el|la|tu|su)';
const COMPLETION_PREFACE = '(?:(?:done|listo|hecho)\\s*[,–—:-]\\s*)?';
const ES_PAST = `(?:he ${ES_COMPLETED}(?:ado|ido)|${ES_COMPLETED}(?:e|i)|actualice|agregue|modifique|reemplace)`;
const CLAIM_EN = atSentenceStart(
  `${COMPLETION_PREFACE}(?:(?:i|we)(?: have|['’]ve)? (?:successfully )?${EN_COMPLETED}\\b|(?:successfully )?${EN_COMPLETED} (?:${EN_OBJECT}|it|its|them|their)\\b)`,
);
const CLAIM_ES = atSentenceStart(
  `${COMPLETION_PREFACE}(?:yo )?(?:(?:lo|la|los|las) )?${ES_PAST}\\b`,
);
const PASSIVE_EN = atSentenceStart(
  `${EN_OBJECT} [^.!?\\n]{1,80}? (?:was|has been) (?:successfully )?${EN_COMPLETED}\\b`,
);
const PASSIVE_ES = atSentenceStart(
  `(?:${ES_OBJECT} [^.!?\\n]{1,80}? se ${ES_COMPLETED}(?:o|io)\\b|se ${ES_COMPLETED}(?:o|io) ${ES_OBJECT}\\b)`,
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

/** Passive tense can describe an event the assistant just looked up. */
export function completedWriteClaim(
  answer: string,
  includePassive: boolean,
): RequestLanguage | null {
  const prose = unquoted(answer);
  if (CLAIM_ES.test(prose) || (includePassive && PASSIVE_ES.test(prose)))
    return 'es';
  if (CLAIM_EN.test(prose) || (includePassive && PASSIVE_EN.test(prose)))
    return 'en';
  return null;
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

const NEW_REQUEST =
  /^(?:(?:please|por favor)[, ]+)?(?:show|tell|list|find|search|look|read|check|get|give|open|describe|run|report|calculate|add up|change in|post-sale|explain|help|how|what|which|when|where|why|can|could|would|never ?mind|do not|don['’]t|forget|ignore|cancel|stop|skip|abort|no|muestra|dime|lista|busca|encuentra|abre|consulta|calcula|explica|ayuda|como|que|cual|cuando|donde|por que|puedes|podrias|olvida|cancela|detente)\b/;

/** Inherit intent only for a short identifying reply to our own question. */
export function looksLikeRecordDetail(text: string): boolean {
  const detail = text.trim();
  return (
    detail.length > 0 &&
    detail.length <= 160 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’&#@()/+_-]*$/u.test(detail) &&
    !NEW_REQUEST.test(fold(detail))
  );
}

/** The owner sees only server-authored copy while a write is unconfirmed. */
export function noWriteAnswer(
  language: RequestLanguage,
  needsRecordDetail = false,
) {
  if (language === 'es')
    return needsRecordDetail
      ? 'No se confirmó ningún cambio en los registros. ¿Cuál es el nombre exacto del registro u otro dato que lo distinga?'
      : 'No se confirmó ningún cambio en los registros.';
  return needsRecordDetail
    ? 'No record change was confirmed. What is the exact record name or another detail that identifies it?'
    : 'No record change was confirmed.';
}
