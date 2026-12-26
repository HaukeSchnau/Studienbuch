import ExpoModulesCore
import UserNotifications

// Our icon shows no number. An earlier app with this bundle identifier can have left one, and its
// messages in Notification Center, and iOS keeps both across an update until the app clears them.
// Android drops an app's messages when it updates, and the old app set no number there.
public final class NotificationReset: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let center = UNUserNotificationCenter.current()
    center.setBadgeCount(0)
    center.removeAllDeliveredNotifications()
    return false
  }
}
