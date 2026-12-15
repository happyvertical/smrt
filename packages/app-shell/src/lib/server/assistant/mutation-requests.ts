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

const EN_OTHER_COMPLETED =
  'inserted|edited|updated|deleted|removed|saved|posted|renamed|replaced';
const EN_COMPLETED = `(?:added|created|changed|${EN_OTHER_COMPLETED})`;
const EN_READ_COMPLETED = `(?:added(?!\\s+up\\b)|created(?!\\s+(?:a|the) summary(?:\\s+(?:of|below|here)\\b|\\s*[.!?;]|$))|changed(?!\\s+nothing\\b)|${EN_OTHER_COMPLETED})`;
const ES_COMPLETED =
  '(?:agreg|anad|cre|insert|edit|actualiz|cambi|elimin|borr|guard|registr|modific|renombr|quit|reemplaz)';
function atSentenceStart(pattern: string) {
  return new RegExp(`(?:^|[.!?]\\s+|\\n)\\s*(?:${pattern})`, 'u');
}

const EN_OBJECT = '(?:a|an|the|your|this|that)';
const ES_OBJECT = '(?:un|una|el|la|tu|su)';
const COMPLETION_PREFACE = '(?:(?:done|listo|hecho)\\s*[,–—:-]\\s*)?';
function englishClaim(actions: string) {
  return atSentenceStart(
    `${COMPLETION_PREFACE}(?:(?:i|we)(?: have|['’]ve)? (?:successfully )?${actions}\\b|(?:successfully )?${actions} (?:${EN_OBJECT}|it|its|them|their)\\b)`,
  );
}

const CLAIM_EN = englishClaim(EN_COMPLETED);
const READ_CLAIM_EN = englishClaim(EN_READ_COMPLETED);
const ES_ACCENTED_STEMS = ES_COMPLETED.replace('anad', 'añad');
const ES_PAST = `(?:he ${ES_ACCENTED_STEMS}(?:ado|ido)|${ES_ACCENTED_STEMS}[éí]|actualicé|agregué|modifiqué|reemplacé)`;
const CLAIM_ES = atSentenceStart(
  `${COMPLETION_PREFACE}(?:yo )?(?:(?:lo|la|los|las) )?${ES_PAST}(?![\\p{L}\\p{M}])`,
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
  return value
    .trim()
    .normalize('NFC')
    .toLowerCase()
    .replace(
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
  const folded = fold(prose);
  if (CLAIM_ES.test(prose) || (includePassive && PASSIVE_ES.test(folded)))
    return 'es';
  const english = includePassive ? CLAIM_EN : READ_CLAIM_EN;
  if (english.test(folded) || (includePassive && PASSIVE_EN.test(folded)))
    return 'en';
  return null;
}

export function directMutationLanguage(text: string): RequestLanguage | null {
  // A quoted or code-scoped command is an example, not a request to run it.
  const prompt = fold(unquoted(text));
  if (
    /^(?:how\b|what\b|which\b|why\b|show me how\b|explain\b|[¿]?como\b|[¿]?que\b|explica\b)/.test(
      prompt,
    )
  )
    return null;
  if (DIRECT_ES.test(prompt.replace(/^¿/, ''))) return 'es';
  return DIRECT_EN.test(prompt) ? 'en' : null;
}

const READ_REQUEST =
  /^(?:show|tell|list|find|search|look|read|check|get|give|open|describe|run|report|calculate|add up|change in|post-sale|summari[sz]e|explain|help|muestra|dime|lista|busca|encuentra|abre|consulta|calcula|resume|resuma|resumir|explica|ayuda)\s+/;
const READ_OBJECT =
  /^(?:me|us|the|this|that|these|those|my|our|all|a|an|about|for|up|el|la|los|las|un|una|este|esta|estos|estas|mi|mis|nuestro|sobre|por)\b/;
const REQUEST_PREFIX = /^(?:please|por favor)[, ]+/;
const REQUEST_MODAL =
  /^(?:(?:can|could|would) you(?: please)?|puedes|podrias|puede|podria)\s+/;
const CANCEL_REQUEST =
  /^(?:never ?mind\b|(?:do not|don['’]t|no)\s+(?:change|edit|update|delete|save|post|cambies|edites|actualices|borres|guardes)\b|(?:forget|ignore|cancel|stop|skip|abort|olvida|cancela|detente)(?:\s+(?:it|that|this|the request|esto|eso|la solicitud)\b|[.!]?$)|no(?:[, ]+(?:thanks|gracias|changes))?[.!]?$)/;
const QUESTION =
  /^(?:how|what|which|when|where|why|who|is|are|was|were|did|does|do|can|could|would|should|como|que|cual|cuando|donde|por que|quien|cuant[oa]s?|es|son|hay|puedes|podrias)\b/;
const QUESTION_PREDICATE =
  /^(?:(?:how|what|when|where|why|who)\s+(?:is|are|was|were|did|does|do|can|could|would|should|happened|changed)|(?:como|que|cuando|donde|por que|quien)\s+(?:se|es|son|esta|estaba|puedo|puede|hay|paso|cambio))\s+\S/;

/** A generic completion has no evidence of its own. */
export function isCompletionAcknowledgment(text: string): boolean {
  return /^(?:all set|all done|done|completed|listo|hecho|completado)[.!…]*$/.test(
    fold(text.trim().normalize('NFKC')),
  );
}

function clarificationRequest(text: string): string {
  return fold(text.trim().normalize('NFKC')).replace(/^[¿¡]\s*/, '');
}

export function isRecordCancellation(text: string): boolean {
  return CANCEL_REQUEST.test(
    clarificationRequest(text).replace(REQUEST_PREFIX, ''),
  );
}

/** A trusted clarification retains intent until the next explicit topic change. */
export function continuesRecordClarification(text: string): boolean {
  const reply = clarificationRequest(text);
  const request = reply.replace(REQUEST_PREFIX, '');
  const action = request.replace(REQUEST_MODAL, '');
  const readVerb = READ_REQUEST.exec(action);
  const clearRead =
    readVerb &&
    (request !== reply ||
      action !== request ||
      READ_OBJECT.test(action.slice(readVerb[0].length)));
  const clearQuestion =
    QUESTION_PREDICATE.test(request) ||
    (request.endsWith('?') && QUESTION.test(request));
  return (
    reply.length > 0 &&
    !clearRead &&
    !clearQuestion &&
    !CANCEL_REQUEST.test(request)
  );
}

/** The owner sees only server-authored copy while a write is unconfirmed. */
export function noWriteAnswer(
  language: RequestLanguage,
  clarification?: 'record' | 'change',
) {
  if (language === 'es') {
    const notice = 'No se confirmó ningún cambio en los registros.';
    if (clarification === 'record')
      return `${notice} ¿Cuál es el nombre exacto del registro u otro dato que lo distinga?`;
    if (clarification === 'change')
      return `${notice} ¿Qué cambio quieres hacer en ese registro?`;
    return notice;
  }
  const notice = 'No record change was confirmed.';
  if (clarification === 'record')
    return `${notice} What is the exact record name or another detail that identifies it?`;
  if (clarification === 'change')
    return `${notice} What change should I make to that record?`;
  return notice;
}
