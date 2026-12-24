/**
 * Names the device a passkey was made on, so you can tell yours apart. Only a guess: iPads say they're Macs.
 *
 * @param userAgent the request's User-Agent header
 */
export function describeDevice(userAgent = ""): string {
  const names: [RegExp, string][] = [
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Android/, "Android"],
    [/Macintosh/, "Mac"],
    [/Windows/, "Windows"],
  ];
  return names.find(([pattern]) => pattern.test(userAgent))?.[1] ?? "Another device";
}
