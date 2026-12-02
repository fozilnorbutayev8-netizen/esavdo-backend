const UNKNOWN_DEVICE_NAME = "Noma'lum qurilma";

/**
 * No User-Agent parser dependency is installed, so raw header values are not
 * persisted or used to infer a device name.
 */
export function getDeviceNameFromUserAgent(
  userAgent: string | undefined,
): string {
  const normalizedHeader = userAgent
    ?.split('')
    .filter((character) => {
      const code = character.charCodeAt(0);
      return !(code <= 0x1f || (code >= 0x7f && code <= 0x9f));
    })
    .join('')
    .slice(0, 512)
    .trim();

  if (!normalizedHeader) return UNKNOWN_DEVICE_NAME;
  // Without a parser dependency, even a valid header maps to the safe fallback.
  return UNKNOWN_DEVICE_NAME;
}
