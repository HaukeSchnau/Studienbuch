/** Where signatures are drawn, without `Signature`'s schemas, for a page that only shows them. */
export * as SignatureBox from "./SignatureBox.ts";

/** The box every signature is drawn on, as wide for its height as the pad on a phone. */
export const box = { width: 1000, height: 350 } as const;
