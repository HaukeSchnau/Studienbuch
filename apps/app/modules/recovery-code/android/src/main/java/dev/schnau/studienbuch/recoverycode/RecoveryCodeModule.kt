package dev.schnau.studienbuch.recoverycode

import android.content.Context
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.util.Base64
import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPasswordOption
import androidx.credentials.PasswordCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.FileOutputStream
import java.io.IOException

// What the Notfallkarte needs from Android: the password manager the person chose in its settings,
// Google Password Manager by default, through the Credential Manager (src/infra/password-manager/),
// whose rejections carry the codes that file sorts, and printing (src/infra/device/download.ts).
class RecoveryCodeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("RecoveryCode")

    // Android keeps an app's passwords for its package, so no build needs a domain.
    Function("canSavePasswords") { true }

    // Returns once the password manager stored the password; closing its sheet throws.
    AsyncFunction("save") Coroutine { user: String, password: String, _: String ->
      val activity = appContext.currentActivity ?: throw failed("No activity")

      try {
        CredentialManager.create(activity)
          .createCredential(activity, CreatePasswordRequest(user, password))
      } catch (e: CreateCredentialCancellationException) {
        throw CodedException("Cancelled", e.type, e)
      } catch (e: CreateCredentialNoCreateOptionException) {
        throw CodedException("Unavailable", e.type, e)
      } catch (e: CreateCredentialProviderConfigurationException) {
        throw CodedException("Unavailable", e.type, e)
      } catch (e: CreateCredentialException) {
        throw CodedException("Failed", e.type, e)
      }

      Unit
    }

    // The password manager's list of this app's saved passwords.
    AsyncFunction("pick") Coroutine { ->
      val activity = appContext.currentActivity ?: throw failed("No activity")

      val credential = try {
        CredentialManager.create(activity)
          .getCredential(activity, GetCredentialRequest(listOf(GetPasswordOption())))
          .credential
      } catch (e: GetCredentialCancellationException) {
        throw CodedException("Cancelled", e.type, e)
      } catch (e: NoCredentialException) {
        throw CodedException("Empty", e.type, e)
      } catch (e: GetCredentialProviderConfigurationException) {
        throw CodedException("Unavailable", e.type, e)
      } catch (e: GetCredentialException) {
        throw CodedException("Failed", e.type, e)
      }

      if (credential !is PasswordCredential) throw failed("Not a password: ${credential.type}")

      mapOf("user" to credential.id, "password" to credential.password)
    }

    // Android's print dialog with a PDF, whose "Als PDF speichern" saves it as a file. The PDF
    // comes as base64 and stays in memory until the print spooler takes it.
    AsyncFunction("print") { pdf: String, name: String ->
      val activity = appContext.currentActivity ?: throw failed("No activity")
      val printing = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager
        ?: throw failed("No print service")

      printing.print(name, Pdf(name, Base64.decode(pdf, Base64.DEFAULT)), null)

      Unit
    }.runOnQueue(Queues.MAIN)
  }

  private fun failed(detail: String) = CodedException("Failed", detail, null)
}

/** Hands the print spooler one finished PDF, whatever page size it asks for. */
private class Pdf(private val name: String, private val bytes: ByteArray) : PrintDocumentAdapter() {
  override fun onLayout(
    old: PrintAttributes?,
    new: PrintAttributes,
    cancel: CancellationSignal?,
    callback: LayoutResultCallback,
    extras: Bundle?,
  ) {
    if (cancel?.isCanceled == true) return callback.onLayoutCancelled()

    val info = PrintDocumentInfo.Builder(name)
      .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
      .build()

    callback.onLayoutFinished(info, old == null)
  }

  override fun onWrite(
    pages: Array<out PageRange>,
    destination: ParcelFileDescriptor,
    cancel: CancellationSignal?,
    callback: WriteResultCallback,
  ) {
    try {
      FileOutputStream(destination.fileDescriptor).use { it.write(bytes) }
      callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
    } catch (e: IOException) {
      callback.onWriteFailed(e.message)
    }
  }
}
