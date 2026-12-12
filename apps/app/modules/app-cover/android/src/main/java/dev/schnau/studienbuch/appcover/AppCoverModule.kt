package dev.schnau.studienbuch.appcover

import android.app.Activity
import android.content.Context
import android.os.Build
import android.util.TypedValue
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView

// While the app lock is on, Android keeps no picture of the app for its recent apps, and a plain
// view covers the window from the moment the app leaves until the views JavaScript chose for its
// return are on screen. Android 13 and later can leave out only the picture; older versions need
// FLAG_SECURE, which also blocks screenshots. A recreated activity starts without it, so each one
// gets it again.
class AppCoverModule : Module() {
  private var on = false
  private var away = false
  private var departures = 0

  override fun definition() = ModuleDefinition {
    Name("AppCover")

    AsyncFunction("protect") { on: Boolean ->
      this@AppCoverModule.on = on
      appContext.currentActivity?.let(::keepNoPicture)
      if (!on) hide()
    }.runOnQueue(Queues.MAIN)

    OnActivityEntersForeground {
      away = false
      appContext.currentActivity?.let(::keepNoPicture)
    }

    OnActivityEntersBackground {
      away = true
      departures += 1
      appContext.currentActivity?.let(::show)
    }

    // JavaScript gives the mark a new token for each return, in the same render that decides what
    // the app shows. Fabric sets the prop in the mount that creates those views, so they exist now.
    View(CoverMark::class) {
      Prop("token") { _: CoverMark, _: Int -> mounted() }
    }
  }

  private fun keepNoPicture(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(!on)
    } else if (on) {
      activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }

  private fun show(activity: Activity) {
    if (!on || cover(activity) != null) return

    val background = TypedValue()
    activity.theme.resolveAttribute(android.R.attr.windowBackground, background, true)

    val view = Cover(activity)
    if (background.type >= TypedValue.TYPE_FIRST_COLOR_INT && background.type <= TypedValue.TYPE_LAST_COLOR_INT) {
      view.setBackgroundColor(background.data)
    } else {
      view.setBackgroundResource(background.resourceId)
    }
    view.elevation = 1000f
    (activity.window.decorView as ViewGroup).addView(
      view,
      ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
    )
  }

  // Two frames later the mounted views have drawn. A departure in between keeps the cover.
  private fun mounted() {
    if (appContext.currentActivity?.let(::cover) == null || away) return

    val departure = departures
    afterFrames(2) { if (departures == departure && !away) hide() }
  }

  private fun afterFrames(count: Int, run: () -> Unit) {
    Choreographer.getInstance().postFrameCallback {
      if (count <= 1) run() else afterFrames(count - 1, run)
    }
  }

  private fun hide() {
    val activity = appContext.currentActivity ?: return
    cover(activity)?.let { (it.parent as? ViewGroup)?.removeView(it) }
  }

  // A JavaScript reload starts a new module while the activity and the cover in it stay, so the
  // module looks for it there rather than keeping it: the new run's first mark lifts the cover the
  // old run put up.
  private fun cover(activity: Activity): Cover? {
    val decor = activity.window.decorView as ViewGroup
    return (0 until decor.childCount).map(decor::getChildAt).filterIsInstance<Cover>().firstOrNull()
  }
}

/** The view over the window while the app is away. */
private class Cover(context: Context) : View(context)

/** The mark JavaScript renders beside what the app shows. It draws nothing. */
class CoverMark(context: Context, appContext: AppContext) : ExpoView(context, appContext)
