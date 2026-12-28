import { encode } from "uqr";

/** Each row uses true for dark squares. */
export type QrCode = readonly (readonly boolean[])[];

/** The border and white padding leave the blank margin cameras need to read the code. */
export function linkQrCode(link: string): QrCode {
  return encode(link, { ecc: "L", border: 2 }).data;
}
