package design.raghavvv.radar;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.RemoteViews;

import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;

/** Builds every widget layout with real data, inflates it like a launcher would, and saves a picture of each size. */
public class WidgetRenderTest {
    static final String SAMPLE = "{\"sentToday\":16,\"cap\":100,\"dueNow\":0,\"later\":9,\"followups\":9,\"repliesToday\":0,"
            + "\"bouncedToday\":0,\"warmNew\":78,\"week\":[{\"day\":\"Wed\",\"sent\":28},{\"day\":\"Thu\",\"sent\":7},{\"day\":\"Fri\",\"sent\":3},"
            + "{\"day\":\"Sat\",\"sent\":3},{\"day\":\"Sun\",\"sent\":0},{\"day\":\"Mon\",\"sent\":22},{\"day\":\"Tue\",\"sent\":16}],"
            + "\"lastRun\":\"2026-12-22T15:59:29.738Z\",\"autopilot\":true,\"leadsToday\":0,\"leadsTotal\":155,\"repliesWeek\":0}";

    @Test
    public void scheduleAndRenderAllSizes() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        // The background job must schedule without throwing (this is what broke build 10-12).
        java.lang.reflect.Method m = SyncJob.class.getDeclaredMethod("doSchedule", Context.class);
        m.setAccessible(true);
        m.invoke(null, ctx);

        RadarWidget.prefs(ctx).edit().putString("json", SAMPLE).remove("update").remove("needsTap").apply();
        RadarWidget.Stats st = RadarWidget.stats(ctx);
        if (!st.ok) throw new AssertionError("sample data did not parse");
        File dir = new File(ctx.getExternalFilesDir(null), "shots");
        dir.mkdirs();
        shot(ctx, RadarWidget.small(ctx, st), 170, 180, new File(dir, "1-small.png"));
        shot(ctx, RadarWidget.wide(ctx, st), 380, 220, new File(dir, "2-wide.png"));
        shot(ctx, RadarWidget.large(ctx, st, 380, false, false), 380, 360, new File(dir, "3-large-short.png"));
        shot(ctx, RadarWidget.large(ctx, st, 200, true, false), 200, 520, new File(dir, "4-tall-narrow.png"));
        shot(ctx, RadarWidget.large(ctx, st, 380, true, false), 380, 520, new File(dir, "5-large.png"));
        shot(ctx, RadarWidget.large(ctx, st, 380, true, true), 380, 700, new File(dir, "6-full-height.png"));
        // The real draw path, as the launcher calls it, must not throw either.
        RadarWidget.drawAll(ctx);
    }

    static void shot(Context ctx, RemoteViews rv, int wDp, int hDp, File out) throws Exception {
        float d = ctx.getResources().getDisplayMetrics().density;
        int w = (int) (wDp * d), h = (int) (hDp * d);
        final View[] holder = new View[1];
        final Exception[] err = new Exception[1];
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            try {
                FrameLayout parent = new FrameLayout(ctx);
                View v = rv.apply(ctx, parent);
                parent.addView(v, new ViewGroup.LayoutParams(w, h));
                parent.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
                parent.layout(0, 0, w, h);
                holder[0] = parent;
            } catch (Exception e) { err[0] = e; }
        });
        if (err[0] != null) throw new AssertionError("layout failed for " + out.getName(), err[0]);
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        b.eraseColor(0xFFB3141B); // wallpaper-ish red behind, to see the corners
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> holder[0].draw(new Canvas(b)));
        try (FileOutputStream f = new FileOutputStream(out)) { b.compress(Bitmap.CompressFormat.PNG, 100, f); }
    }
}
