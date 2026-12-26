import { useState } from "react";

/** `value` as it was when the component first showed, such as the list a sheet opened over. */
export const useOpened = <A>(value: A): A => useState(() => value)[0];
