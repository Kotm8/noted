package com.noted.android.features.tracker

import android.content.Context
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.noted.android.R
import java.util.concurrent.FutureTask
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class TrackerWidgetProviderTest {
    @Test
    fun trackerReplacesConnectingPromptWhenLauncherReusesItsView() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val checks = FutureTask {
            for (size in TrackerWidgetProvider.Size.entries) {
                checkLoadingTransition(instrumentation.targetContext, size)
            }
        }
        instrumentation.runOnMainSync(checks)
        checks.get()
    }

    private fun checkLoadingTransition(context: Context, size: TrackerWidgetProvider.Size) {
        val snapshot = TrackerWidgetData(JSONObject("""{"tracker":{"revision":1}}"""))
        val loading = TrackerWidgetProvider.layout(context, 1, size, null, signedIn = true)
        val rendered = loading.apply(context, FrameLayout(context))
        val prompt = rendered.findViewById<TextView>(R.id.widget_prompt)
        val tracker = rendered.findViewById<View>(R.id.widget_content)
        assertEquals(context.getString(R.string.tracker_widget_loading), prompt.text.toString())
        assertEquals(View.VISIBLE, prompt.visibility)
        assertEquals(View.GONE, tracker.visibility)

        val ready = TrackerWidgetProvider.layout(context, 1, size, snapshot, signedIn = true)
        ready.reapply(context, rendered)

        assertEquals(View.GONE, prompt.visibility)
        assertEquals(View.VISIBLE, tracker.visibility)
    }
}
