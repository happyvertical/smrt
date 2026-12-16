/** Why a ticket was refused. Codes are stable; messages are for people. */
export type TicketErrorCode =
  | 'malformed'
  | 'unsupported_type'
  | 'unsupported_algorithm'
  | 'unknown_key'
  | 'bad_signature'
  | 'wrong_issuer'
  | 'wrong_audience'
  | 'missing_scope'
  | 'not_yet_valid'
  | 'expired'
  | 'lifetime_too_long';

export class TicketError extends Error {
  readonly code: TicketErrorCode;

  constructor(code: TicketErrorCode, message: string) {
    super(message);
    this.name = 'TicketError';
    this.code = code;
  }
}
