import type { FieldDef, ModelInfo } from './types.js';

const sensitiveName =
  /password|passwd|passphrase|passcode|credential|secret|token|apikey|privatekey|accesskey|authkey|encryptionkey|recoverykey|creditcard|debitcard|cardnumber|securitycode|cardpin|bankaccount|routingnumber|socialsecurity|onetimecode|pincode|ssn|cvv|cvc|^pin$|^otp$/i;

export function allowsRecordDictation(
  model: ModelInfo,
  name: string,
  field: FieldDef & {
    sensitive?: boolean;
    sensitivity?: string;
    readOnly?: boolean;
    readonly?: boolean;
  },
): boolean {
  // Only the model's own explicitly typed fields carry the App Shell definition.
  // Inherited and unknown fields might be rendered as text by the generic form.
  return (
    model.ownFields.includes(name) &&
    field.type === 'text' &&
    !field.ref &&
    !field.choices &&
    !field.money &&
    !field.hidden &&
    !field.calculated &&
    !field.readOnly &&
    !field.readonly &&
    !field.sensitive &&
    (field.sensitivity === undefined || field.sensitivity === 'public') &&
    ![name, field.label ?? ''].some((label) =>
      sensitiveName.test(label.normalize('NFKC').replace(/[^a-z0-9]/gi, '')),
    )
  );
}

export function readRecordDictationFields(key: string): Set<string> {
  try {
    const fields: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (
      Array.isArray(fields) &&
      fields.every((field) => typeof field === 'string')
    ) {
      return new Set(fields);
    }
  } catch {
    // Privacy mode, storage permissions, or invalid data: start with no selection.
  }
  return new Set();
}

export function writeRecordDictationFields(
  key: string,
  fields: Set<string>,
): void {
  try {
    if (fields.size === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify([...fields]));
  } catch {
    // The current form can still use the selection if storage is unavailable.
  }
}
