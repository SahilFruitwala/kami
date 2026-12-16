/**
 * A Kindle's personal document address. Only Amazon's Kindle domains are
 * accepted, so the server's mail key can't be used to mail anyone else.
 */
const KINDLE_ADDRESS = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9_])?@(?:free\.)?kindle\.(?:com|cn)$/;

/** The address normalized for storing and sending, or null when it isn't a Kindle address. */
export function parseKindleAddress(raw: string): string | null {
  const address = raw.trim().toLowerCase();
  return KINDLE_ADDRESS.test(address) ? address : null;
}
