/** Where signatures are drawn, without `Signature`'s schemas, for a page that only shows them. */
export * as SignatureBox from "./SignatureBox.ts";

/** The box every signature is stored on. `Signature.fit` brings a drawing there from its field. */
export const box = { width: 1000, height: 350 } as const;
