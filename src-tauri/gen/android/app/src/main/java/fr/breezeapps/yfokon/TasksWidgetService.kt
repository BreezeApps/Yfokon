package fr.breezeapps.yfokon

import android.content.Context
import android.content.Intent
import android.database.DatabaseErrorHandler
import android.database.sqlite.SQLiteDatabase
import android.text.format.DateUtils
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import java.io.File
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

private const val MAX_TASKS = 50

class TasksWidgetService : RemoteViewsService() {
  override fun onGetViewFactory(intent: Intent): RemoteViewsFactory =
    TasksWidgetFactory(applicationContext)
}

private class WidgetTask(val id: Long, val name: String, val dueDate: Long?)

private class TasksWidgetFactory(private val context: Context) :
  RemoteViewsService.RemoteViewsFactory {
  private var tasks = listOf<WidgetTask>()

  override fun onCreate() {}

  override fun onDestroy() {}

  /** Called on a background thread. */
  override fun onDataSetChanged() {
    try {
      tasks = loadTasks()
    } catch (e: Exception) {
      // Keep the previous tasks, the next update will try again
      Log.e("TasksWidget", "Failed to read the tasks", e)
    }
  }

  private fun loadTasks(): List<WidgetTask> {
    // Same path as getDbPath() in src/lib/db/dbManager.ts
    val file = File(context.applicationInfo.dataDir, "Yfokon.yfdb")
    if (!file.exists()) return emptyList()

    // Android's default handler deletes the file when it looks corrupt: never do that here
    val keepFile = DatabaseErrorHandler { Log.e("TasksWidget", "The database looks corrupt") }
    val query = "SELECT id, names, due_date FROM tasks WHERE status IS NOT 'done' " +
      "ORDER BY due_date IS NULL, due_date, task_order, id LIMIT $MAX_TASKS"
    return SQLiteDatabase
      .openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY, keepFile)
      .use { db ->
        db.rawQuery(query, null).use { cursor ->
          val result = mutableListOf<WidgetTask>()
          while (cursor.moveToNext()) {
            result += WidgetTask(
              cursor.getLong(0),
              cursor.getString(1) ?: "",
              cursor.getString(2)?.let(::parseDate)
            )
          }
          result
        }
      }
  }

  /** Dates are stored by JavaScript's toISOString(), in UTC. */
  private fun parseDate(date: String): Long? {
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return try {
      format.parse(date)?.time
    } catch (_: ParseException) {
      null
    }
  }

  override fun getCount() = tasks.size

  override fun getViewAt(position: Int): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.tasks_widget_item)
    // The list may have shrunk since the launcher asked for its size
    val task = tasks.getOrNull(position) ?: return views

    views.setTextViewText(R.id.widget_task_name, task.name)
    if (task.dueDate == null) {
      views.setViewVisibility(R.id.widget_task_date, View.GONE)
    } else {
      val flags = DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or
        DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_ABBREV_ALL
      val late = task.dueDate < System.currentTimeMillis()
      views.setViewVisibility(R.id.widget_task_date, View.VISIBLE)
      views.setTextViewText(
        R.id.widget_task_date, DateUtils.formatDateTime(context, task.dueDate, flags)
      )
      views.setTextColor(
        R.id.widget_task_date,
        context.getColor(if (late) R.color.widget_late else R.color.widget_secondary)
      )
    }
    views.setOnClickFillInIntent(R.id.widget_task, Intent())
    return views
  }

  override fun getLoadingView(): RemoteViews? = null

  override fun getViewTypeCount() = 1

  override fun getItemId(position: Int) = tasks.getOrNull(position)?.id ?: -1L

  override fun hasStableIds() = true
}
