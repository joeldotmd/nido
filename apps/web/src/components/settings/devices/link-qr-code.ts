/** Each row uses true for dark squares. */
export type QrCode = readonly (readonly boolean[])[];

/** Return null to show only the text code until a QR encoder is available. */
export function linkQrCode(_link: string): QrCode | null {
  return null;
}
