// The sherpa-onnx runtime (Apache-2.0) runs native code with the permissions of the current user.
// Pin every package by version and SHA-512 hash.

export type SpeechRuntimePins = {
  version: string;
  /** The package Chats loads. */
  main: string;
  /** SHA-512 hashes in npm integrity format. */
  integrity: Readonly<Record<string, string>>;
  /** Maximum combined size of the main package and one platform package on disk. */
  bytes: number;
};

export const speechRuntime: SpeechRuntimePins = {
  version: "2.0.4",
  main: "sherpa-onnx-node",
  integrity: {
    "sherpa-onnx-node":
      "sha512-VAwp1vsgjFH7k9OyLiAldKujzEGW7fUqXxBLgYfxIA4nQoJL5sHbpuMA+xfT0bo6XIIlOMPQUMTHaVR96++BhA==",
    "sherpa-onnx-linux-x64":
      "sha512-jN2ZD8zg7WNLJtE9+qBytyQ6okyppEEfnjOZYE2dRQL1fLlfCwpA94y2W1RoF99dI6KxYHanvWILIqs0jsRSBQ==",
    "sherpa-onnx-linux-arm64":
      "sha512-iou2bxfwlEhQ+mx5D44dBL3RtpkZGdPmpFUrNEy2wORZRVJHZKSI4o+GyafWw/IkCpRF9eCGGZtFM0K1Nx6eMA==",
    "sherpa-onnx-darwin-x64":
      "sha512-5xy7EAeHETMxumpvH9XVNCu6ObK9SuSdqgYUoU73Ov3POAh7VM0axUGjPrfenRrdfkoomcs2jaTg48NvHama1Q==",
    "sherpa-onnx-darwin-arm64":
      "sha512-s4NckU2HXB+cdWVELMnSGcTEzPUXB4lHGipESIuCWnUdsLWE68YmGuxczykgaWqci5uHFp2Szd19YRcjsSAv4Q==",
    "sherpa-onnx-win-x64":
      "sha512-Lf1A2KpglbuiGpGDZYmZmsCmo52VzpKJD/3UU2ZGbva1vx2SdrOy6regSTJEJ5+qLS+eyJTYZ6O78gwWNFPR3g==",
    "sherpa-onnx-win-ia32":
      "sha512-Iv1TkWJw1VAtI8+9mPHvzRFLJiwOnhL+qXlTfvyf/vcbx96saGWGoWD4yiQF/q4OZMg10JZXAtgZsKGFib8Wig==",
    "sherpa-onnx-win-arm64":
      "sha512-kYLuNMj2Gl+smZhqwrxeVa1t+TyM4Q/flcQ05aAWgt9xZp82augzRZCOozrROZ+Ez/z4teI1d92KmNp5tB/lww==",
  },
  bytes: 43_100_000,
};

/** Returns null for unsupported platforms, including Linux with musl. */
export function platformPackage(
  pins: SpeechRuntimePins,
  computer: { platform: string; arch: string; musl: boolean } = thisComputer(),
): string | null {
  if (computer.musl) return null;
  const system = computer.platform === "win32" ? "win" : computer.platform;
  const name = `sherpa-onnx-${system}-${computer.arch}`;
  return Object.hasOwn(pins.integrity, name) ? name : null;
}

function thisComputer() {
  const { platform, arch } = process;
  // Only a glibc system reports a glibc version.
  const report = platform === "linux" ? process.report?.getReport() : undefined;
  const header: unknown = Reflect.get(Object(report), "header");
  const musl = platform === "linux" && !Reflect.get(Object(header), "glibcVersionRuntime");
  return { platform, arch, musl };
}
