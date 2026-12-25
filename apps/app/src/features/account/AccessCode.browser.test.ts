import { expect, it } from "@effect/vitest";
import { Access } from "@stu/api/Access";
import { Busy } from "@stu/api/Busy";
import * as RpcClientError from "effect/rpc/RpcClientError";

import { AccessCode } from "./AccessCode.ts";

it("only the server's own answer says that it was busy and the code still counts", () => {
  const lost = RpcClientError.RpcClientError.make({
    reason: RpcClientError.RpcClientDefect.make({ message: "The connection broke", cause: null }),
  });

  expect([
    AccessCode.reasonOf(Busy.TryAgain.make()),
    AccessCode.reasonOf(lost),
    AccessCode.reasonOf(Access.CodeUnavailable.make()),
    AccessCode.reasonOf(Access.RateLimited.make({ retryAfterSeconds: 60 })),
  ]).toEqual(["busy", "offline", "unavailable", "rate-limited"]);
});
