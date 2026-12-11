import { type ConfigPlugin, withInfoPlist } from "expo/config-plugins";

/**
 * The domain iOS saves and reads the Notfallkarte under (ios/RecoveryCodeModule.swift). iOS refuses
 * one outside the build's webcredentials entitlement, so it takes `withPasskeys`'s domain. Android
 * keeps an app's passwords for its package and needs nothing here.
 */
export const withRecoveryCode: ConfigPlugin<{ readonly associatedDomain: string | undefined }> = (
  config,
  { associatedDomain },
) =>
  associatedDomain === undefined
    ? config
    : withInfoPlist(config, (plist) => {
        plist.modResults["StudienbuchPasswordDomain"] = associatedDomain;

        return plist;
      });
