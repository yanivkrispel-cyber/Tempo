/**
 * How an E.164 phone is shown (the API stores E.164, docs/27 section 4.2). Israeli numbers in the local form
 * people read and dial: mobiles 05X-XXX-XXXX, landlines 0X-XXX-XXXX. Anything else stays E.164.
 */
export function displayPhone(e164: string): string {
  const local = /^\+972(\d{8,9})$/.exec(e164)?.[1];
  if (!local) return e164;
  const national = `0${local}`;
  return national.length === 10
    ? `${national.slice(0, 3)}-${national.slice(3, 6)}-${national.slice(6)}`
    : `${national.slice(0, 2)}-${national.slice(2, 5)}-${national.slice(5)}`;
}
