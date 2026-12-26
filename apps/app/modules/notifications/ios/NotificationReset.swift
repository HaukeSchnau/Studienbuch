import ExpoModulesCore
import UserNotifications

// Our icon shows no number. The app that had this bundle identifier before set one and left its
// messages in Notification Center, and iOS keeps both across an update until the app clears them.
// Android drops an app's notifications when it updates, and its launchers count only those.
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
