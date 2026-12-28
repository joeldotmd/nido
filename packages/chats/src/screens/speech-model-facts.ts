import type { SpeechModel } from "../contract";

export const errorRateOf = ({ wordErrorRate }: SpeechModel) =>
  wordErrorRate === null ? null : `${wordErrorRate.toFixed(1)}%`;

/** Round the error rate first so the two percentages shown add up to 100%. */
export const accuracyOf = ({ wordErrorRate }: SpeechModel) =>
  wordErrorRate === null ? null : `${(100 - Number(wordErrorRate.toFixed(1))).toFixed(1)}%`;
