import { type GestureResponderEvent, type NativeTouchEvent, Platform } from "react-native";

/** The top left of the view a touch started on, on its page. */
export interface Corner {
  readonly left: number;
  readonly top: number;
}

/** The corner of the view that takes the touch, for {@link touchPoint} while it moves. */
export const touchCorner = ({ nativeEvent }: GestureResponderEvent): Corner => ({
  left: nativeEvent.pageX - nativeEvent.locationX,
  top: nativeEvent.pageY - nativeEvent.locationY,
});

/**
 * Where a touch is on the view it started on, also once it has left it. A browser can scroll the
 * view away in the middle of a touch, and its touches measure from where the view is now. The
 * phones measure from the corner at the start.
 */
export const touchPoint = (touch: NativeTouchEvent, { left, top }: Corner) =>
  Platform.OS === "web"
    ? { x: touch.locationX, y: touch.locationY }
    : { x: touch.pageX - left, y: touch.pageY - top };
