// A phone never keeps an account in memory only (`public-computer.ts`), so nothing guards it.

/** Guards a public computer's account in its tab: only a browser has one. */
export function PublicComputerGuard() {
  return null;
}
