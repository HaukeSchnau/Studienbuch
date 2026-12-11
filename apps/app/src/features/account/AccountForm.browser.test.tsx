import { expect, it } from "@effect/vitest";

import { render } from "../../infra/testing/render.tsx";
import { ProblemBox } from "./AccountForm.tsx";

// The box announced itself through an API react-native-web lacks, and a wrong password took the
// web app down. The native types declare that API, so only a browser catches it.
it("shows a sign-in problem on the web as an alert", async () => {
  await using view = await render(<ProblemBox>E-Mail oder Passwort stimmt nicht.</ProblemBox>);

  await expect
    .element(view.getByRole("alert"))
    .toHaveTextContent("E-Mail oder Passwort stimmt nicht.");
});
