package com.noted.android.features.tracker

import android.appwidget.AppWidgetManager
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.isVisible
import androidx.core.widget.doAfterTextChanged
import com.noted.android.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

class TrackerWidgetPickerActivity : AppCompatActivity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var id = -1
    private var data: TrackerWidgetData? = null
    private var busy = false
    private lateinit var title: TextView
    private lateinit var search: EditText
    private lateinit var scroll: ScrollView
    private lateinit var rows: LinearLayout
    private lateinit var message: TextView

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1)
        if (id !in TrackerWidget.widgetIds(this)) {
            finish()
            return
        }
        val account = TrackerWidget.read(this)
        data = account
        build()
        show()
        if (account != null) scope.launch {
            val fresh = TrackerWidget.refresh(this@TrackerWidgetPickerActivity)
            if (fresh?.identity != account.identity) finish()
            else if (!busy) {
                data = fresh
                show()
            }
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun build() {
        val background = GradientDrawable().apply {
            setColor(getColor(R.color.widget_surface))
            setStroke(dp(1), getColor(R.color.widget_border))
            cornerRadius = dp(16).toFloat()
        }
        val sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(4), dp(14), dp(12))
            this.background = background
            isFocusableInTouchMode = true
        }
        val header = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        title = label(18f).apply { setTypeface(typeface, Typeface.BOLD) }
        header.addView(title, LinearLayout.LayoutParams(0, dp(48), 1f))
        val close = ImageButton(this).apply {
            setImageResource(R.drawable.widget_tracker_close)
            setBackgroundResource(android.R.color.transparent)
            contentDescription = "Close picker"
            setOnClickListener { finish() }
        }
        header.addView(close, dp(48), dp(48))
        sheet.addView(header)
        search = EditText(this).apply {
            textSize = 15f
            setSingleLine(true)
            inputType = InputType.TYPE_CLASS_TEXT
            imeOptions = EditorInfo.IME_ACTION_DONE
            hint = "Find an activity"
            setTextColor(getColor(R.color.widget_text))
            setHintTextColor(getColor(R.color.widget_muted))
            backgroundTintList = ColorStateList.valueOf(getColor(R.color.widget_muted))
            doAfterTextChanged { show() }
        }
        sheet.addView(search, LinearLayout.LayoutParams(-1, dp(48)))
        rows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        scroll = ScrollView(this).apply { addView(rows); isFillViewport = false }
        sheet.addView(scroll, LinearLayout.LayoutParams(-1, -2))
        message = label(13f).apply {
            setTextColor(getColor(R.color.widget_muted))
            setPadding(dp(3), dp(4), dp(3), dp(1))
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        sheet.addView(message, LinearLayout.LayoutParams(-1, -2))
        setContentView(sheet)
        sheet.requestFocus()
        val width = minOf(resources.displayMetrics.widthPixels - dp(24), dp(420))
        window.setLayout(width, WindowManager.LayoutParams.WRAP_CONTENT)
        window.setGravity(Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL)
        window.attributes = window.attributes.apply { y = dp(12) }
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
        setFinishOnTouchOutside(true)
    }

    private fun show(error: String? = null) {
        val snapshot = data
        val signIn = snapshot == null || snapshot.status == "signed-out"
        title.text = if (snapshot?.currentId == null) "Choose activity" else "Switch activity"
        val query = search.text.toString().trim()
        val activities = if (signIn) emptyList() else snapshot?.activities.orEmpty()
        val matches = activities.filter { it.name.contains(query, ignoreCase = true) }
        search.isVisible = activities.isNotEmpty()
        search.isEnabled = !busy
        rows.removeAllViews()
        matches.forEach { rows.addView(row(it, snapshot)) }
        scroll.isVisible = matches.isNotEmpty()
        scroll.layoutParams = scroll.layoutParams.apply { height = dp(matches.size.coerceAtMost(5) * 48) }
        message.text = when {
            busy -> "Updating tracker…"
            error != null -> error
            signIn -> "Sign in to Noted to track time."
            snapshot?.status == "offline" -> "Offline. Connect to start or switch activities."
            snapshot?.tracker == null -> "Connecting to tracker…"
            activities.isEmpty() -> "Add your first activity in Noted Settings."
            matches.isEmpty() -> "No matching activities."
            else -> ""
        }
        message.isVisible = message.text.isNotEmpty()
    }

    private fun row(activity: WidgetActivity, snapshot: TrackerWidgetData?): View {
        val current = activity.id == snapshot?.currentId
        val status = if (snapshot?.active != null) "Current" else "Paused"
        return LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(-1, dp(48))
            setPadding(dp(8), 0, dp(8), 0)
            setBackgroundResource(R.drawable.widget_tracker_action)
            if (!current) backgroundTintList = ColorStateList.valueOf(getColor(R.color.widget_surface))
            val dot = View(context).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(activityColor(context, activity.color, R.color.widget_muted))
                }
            }
            addView(dot, dp(9), dp(9))
            val name = label(15f).apply {
                text = activity.name
                isSingleLine = true
                ellipsize = TextUtils.TruncateAt.END
                setPadding(dp(10), 0, dp(8), 0)
            }
            addView(name, LinearLayout.LayoutParams(0, -1, 1f))
            if (current) addView(label(12f).apply {
                text = status
                setTextColor(getColor(R.color.widget_muted))
            })
            contentDescription = if (current) "${activity.name}, $status" else activity.name
            isEnabled = !busy
            isFocusable = true
            setOnClickListener { select(activity) }
        }
    }

    private fun select(activity: WidgetActivity) {
        if (busy) return
        val snapshot = data ?: return
        if (activity.id == snapshot.currentId) {
            finish()
            return
        }
        busy = true
        show()
        scope.launch {
            val error = TrackerWidget.act(this@TrackerWidgetPickerActivity, id, snapshot.token,
                snapshot.revision, "start", activity.id)
            if (error == null) finish()
            else {
                data = TrackerWidget.read(this@TrackerWidgetPickerActivity)?.takeIf { it.identity == snapshot.identity }
                busy = false
                show(error)
            }
        }
    }

    private fun label(size: Float) = TextView(this).apply {
        textSize = size
        gravity = Gravity.CENTER_VERTICAL
        setTextColor(getColor(R.color.widget_text))
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()
}
