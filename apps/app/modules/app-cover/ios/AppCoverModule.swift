import ExpoModulesCore
import UIKit

// While the app lock is on, a plain view covers the window from the moment the app resigns active
// until the views JavaScript chose for its return are on screen, so neither the app switcher's
// picture nor the first frames back show the screen it left. It has to go in within the
// notification itself: iOS takes the picture without waiting for JavaScript (Apple's QA1838).
public class AppCoverModule: Module {
  private var on = false
  private var cover: UIView?
  private var departures = 0
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("AppCover")

    OnCreate {
      self.observer = NotificationCenter.default.addObserver(
        forName: UIApplication.willResignActiveNotification, object: nil, queue: .main
      ) { [weak self] _ in self?.depart() }
    }

    OnDestroy {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
    }

    AsyncFunction("protect") { (on: Bool) in
      self.on = on
      if !on { self.hide() }
    }.runOnQueue(.main)

    // JavaScript gives the mark a new token for each return, in the same render that decides what
    // the app shows. Fabric sets the prop in the mount that creates those views, so they exist now.
    View(CoverMark.self) {
      Prop("token") { (_: CoverMark, _: Int) in
        self.mounted()
      }
    }
  }

  private func depart() {
    departures += 1
    guard on, cover == nil else { return }

    let window = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
      .first(where: \.isKeyWindow)

    guard let window else { return }

    let view = UIView(frame: window.bounds)
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.backgroundColor = UIColor(named: "SplashScreenBackground") ?? .systemBackground
    window.addSubview(view)
    cover = view
  }

  // Two display frames later the mounted views have drawn. A departure in between keeps the cover.
  private func mounted() {
    guard cover != nil, UIApplication.shared.applicationState == .active else { return }

    let departure = departures
    Frames.after(2) { [weak self] in
      guard let self, self.departures == departure,
        UIApplication.shared.applicationState == .active
      else { return }
      self.hide()
    }
  }

  private func hide() {
    cover?.removeFromSuperview()
    cover = nil
  }
}

/** The mark JavaScript renders beside what the app shows. It draws nothing. */
public final class CoverMark: ExpoView {}

/** Runs `done` on the main queue after `count` display frames. The display link holds it until then. */
private final class Frames: NSObject {
  private var left: Int
  private let done: () -> Void

  private init(_ count: Int, _ done: @escaping () -> Void) {
    left = count
    self.done = done
  }

  static func after(_ count: Int, _ done: @escaping () -> Void) {
    let frames = Frames(count, done)
    CADisplayLink(target: frames, selector: #selector(tick)).add(to: .main, forMode: .common)
  }

  @objc private func tick(_ link: CADisplayLink) {
    left -= 1
    guard left <= 0 else { return }
    link.invalidate()
    done()
  }
}
