import { useState } from "react";

/** A measured length, `undefined` until its view was laid out, and what takes a new one. */
export const useMeasured = () => useState<number>();
