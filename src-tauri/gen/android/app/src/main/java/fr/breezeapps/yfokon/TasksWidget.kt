package fr.breezeapps.yfokon

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.RemoteViews

class TasksWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    for (id in ids) {
      val list = Intent(context, TasksWidgetService::class.java)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
      list.data = Uri.parse(list.toUri(Intent.URI_INTENT_SCHEME))

      val views = RemoteViews(context.packageName, R.layout.tasks_widget)
      views.setRemoteAdapter(R.id.widget_list, list)
      views.setEmptyView(R.id.widget_list, R.id.widget_empty)
      views.setOnClickPendingIntent(R.id.widget_root, openApp(context, id, mutable = false))
      views.setPendingIntentTemplate(R.id.widget_list, openApp(context, id, mutable = true))
      manager.updateAppWidget(id, views)
    }
    manager.notifyAppWidgetViewDataChanged(ids, R.id.widget_list)
  }

  private fun openApp(context: Context, widgetId: Int, mutable: Boolean): PendingIntent {
    val intent = Intent(context, MainActivity::class.java)
      .setAction(Intent.ACTION_MAIN)
      .addCategory(Intent.CATEGORY_LAUNCHER)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val mutability = when {
      !mutable -> PendingIntent.FLAG_IMMUTABLE
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> PendingIntent.FLAG_MUTABLE
      else -> 0
    }
    val requestCode = widgetId * 2 + (if (mutable) 1 else 0)
    return PendingIntent.getActivity(
      context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutability
    )
  }

  companion object {
    fun refresh(context: Context) {
      val ids = AppWidgetManager.getInstance(context)
        ?.getAppWidgetIds(ComponentName(context, TasksWidget::class.java))
      if (ids == null || ids.isEmpty()) return
      context.sendBroadcast(
        Intent(context, TasksWidget::class.java)
          .setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
      )
    }
  }
}
