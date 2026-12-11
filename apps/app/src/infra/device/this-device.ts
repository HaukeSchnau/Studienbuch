import { Platform } from "react-native";

// What a phone calls itself in "Geräte" (`DeviceName`). iOS tells an app no model without a
// native module, so an iPhone is "iPhone"; Android names its maker and model.

/** The name this device gives itself, such as "iPhone" or "Google Pixel 8". */
export const thisDeviceName = (): string => {
  if (Platform.OS === "ios") return Platform.isPad ? "iPad" : "iPhone";

  if (Platform.OS === "android") {
    const maker = Platform.constants.Manufacturer.trim();
    const model = Platform.constants.Model.trim();

    if (model === "") return "Android-Gerät";

    // "Google" and "Pixel 8", but "samsung" and "SM-S911B", or "OnePlus" and "OnePlus 12".
    return model.toLowerCase().startsWith(maker.toLowerCase())
      ? model
      : `${maker.charAt(0).toUpperCase()}${maker.slice(1)} ${model}`;
  }

  return "Gerät";
};
