import AuthenticationServices
import ExpoModulesCore
import Security

// What the Notfallkarte needs from iOS: the password manager (src/infra/password-manager/), whose
// rejections carry the codes that file sorts, and the print sheet (src/infra/device/download.ts).
public class RecoveryCodeModule: Module {
  // The delegate of the picker that is open, which ASAuthorizationController holds only weakly.
  private var picker: Picker?

  public func definition() -> ModuleDefinition {
    Name("RecoveryCode")

    // iOS saves and reads passwords only for a domain in the app's webcredentials entitlement. The
    // plugin beside this file writes that domain here, and a build without one has none.
    Function("canSavePasswords") { () -> Bool in Self.domain != nil }

    AsyncFunction("save") { (user: String, password: String, title: String, promise: Promise) in
      guard let domain = Self.domain else {
        return promise.reject("Unavailable", "This build has no associated domain")
      }

      let credential = ASPasswordCredential(user: user, password: password)

      // From iOS 26.2 the password lands in the password manager the person chose, and the call
      // doesn't say whether it did. The caller reads it back.
      if #available(iOS 26.2, *) {
        let anchor = Self.anchor()

        Task { @MainActor in
          do {
            try await ASCredentialDataManager().save(
              password: credential, for: ASAutoFillURLScope(host: domain), title: title,
              anchor: anchor)
            promise.resolve()
          } catch {
            Self.reject(promise, error)
          }
        }
      } else {
        SecAddSharedWebCredential(domain as CFString, user as CFString, password as CFString) {
          error in
          if let error {
            let failure = error as Error as NSError
            // errSecUserCanceled: the person said no to the system's question.
            if failure.code == -128 {
              promise.reject("Cancelled", failure.localizedDescription)
            } else {
              promise.reject("Failed", "\(failure.domain) \(failure.code)")
            }
          } else {
            promise.resolve()
          }
        }
      }
    }.runOnQueue(.main)

    // The system's list of this domain's saved passwords, after Face ID or the passcode.
    AsyncFunction("pick") { (promise: Promise) in
      guard Self.domain != nil else {
        return promise.reject("Unavailable", "This build has no associated domain")
      }

      let picker = Picker(promise: promise) { [weak self] in self?.picker = nil }
      self.picker = picker

      let controller = ASAuthorizationController(authorizationRequests: [
        ASAuthorizationPasswordProvider().createRequest()
      ])
      controller.delegate = picker
      controller.presentationContextProvider = picker
      controller.performRequests(options: .preferImmediatelyAvailableCredentials)
    }.runOnQueue(.main)

    // The print sheet with a PDF, whose share button also saves it to Files. The PDF comes as
    // base64 and stays in memory.
    AsyncFunction("print") { (pdf: String, name: String, promise: Promise) in
      guard let data = Data(base64Encoded: pdf) else {
        return promise.reject("Failed", "The PDF isn't base64")
      }

      let info = UIPrintInfo.printInfo()
      info.jobName = name
      info.outputType = .general

      let controller = UIPrintInteractionController.shared
      controller.printInfo = info
      controller.printingItem = data
      controller.present(animated: true) { _, _, error in
        if let error {
          promise.reject("Failed", (error as NSError).localizedDescription)
        } else {
          promise.resolve()
        }
      }
    }.runOnQueue(.main)
  }

  static var domain: String? {
    Bundle.main.object(forInfoDictionaryKey: "StudienbuchPasswordDomain") as? String
  }

  static func anchor() -> ASPresentationAnchor {
    UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first { $0.isKeyWindow } ?? ASPresentationAnchor()
  }

  // With no saved password, iOS 27 shows nothing and answers "canceled" at once, as when the person
  // closes the list, so a pick can't report Empty.
  static func reject(_ promise: Promise, _ error: Error) {
    let failure = error as NSError

    guard failure.domain == ASAuthorizationError.errorDomain else {
      return promise.reject("Failed", "\(failure.domain) \(failure.code)")
    }

    switch ASAuthorizationError.Code(rawValue: failure.code) {
    case .canceled: promise.reject("Cancelled", "ASAuthorizationError \(failure.code)")
    default: promise.reject("Failed", "ASAuthorizationError \(failure.code)")
    }
  }
}

private class Picker: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding
{
  private let promise: Promise
  private let done: () -> Void

  init(promise: Promise, done: @escaping () -> Void) {
    self.promise = promise
    self.done = done
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    RecoveryCodeModule.anchor()
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    if let credential = authorization.credential as? ASPasswordCredential {
      promise.resolve(["user": credential.user, "password": credential.password])
    } else {
      promise.reject("Failed", "Not a password: \(type(of: authorization.credential))")
    }

    done()
  }

  func authorizationController(
    controller: ASAuthorizationController, didCompleteWithError error: Error
  ) {
    RecoveryCodeModule.reject(promise, error)
    done()
  }
}
