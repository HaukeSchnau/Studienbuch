import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

/**
 * Reads every variable `NAME` from the file named by `NAME_FILE` when that is set, and from `env`
 * otherwise. Systemd credentials, Docker and Kubernetes secrets and plain variables then all work
 * unchanged (ADR 0004).
 */
export const provider = Effect.fn("SecretFiles.provider")(function* (
  env: ConfigProvider.ConfigProvider,
) {
  const fs = yield* FileSystem.FileSystem;

  const files = ConfigProvider.make((path) =>
    Effect.flatMap(env.load([...path, "FILE"]), (node) =>
      node?._tag === "Value"
        ? fs.readFileString(node.value).pipe(
            Effect.mapBoth({
              onSuccess: (content) => ConfigProvider.makeValue(content.trim()),
              onFailure: (cause) =>
                new ConfigProvider.SourceError({
                  message: `Cannot read ${path.join("_")}_FILE at ${node.value}`,
                  cause,
                }),
            }),
          )
        : Effect.undefined,
    ),
  );

  return ConfigProvider.orElse(files, env);
});

/** The process environment, with `*_FILE` secrets. */
export const layer = ConfigProvider.fromEnv().pipe(provider, ConfigProvider.layer);

export * as SecretFiles from "./SecretFiles.ts";
