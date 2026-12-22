package design.raghavvv.radar;

import android.appwidget.AppWidgetHost;
import android.appwidget.AppWidgetHostView;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;

import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collections;

/** Places the widget in a real widget host, the way a launcher does, and pictures it at each size the person can drag it to. */
public class RealHostTest {
    @Test
    public void placeAndResize() throws Exception {
        Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
        RadarWidget.prefs(ctx).edit().putString("json", WidgetRenderTest.SAMPLE).remove("update").remove("needsTap").apply();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        AppWidgetHost host = new AppWidgetHost(ctx, 7341);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(host::startListening);
        int id = host.allocateAppWidgetId();
        android.app.UiAutomation ui = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        ui.adoptShellPermissionIdentity("android.permission.BIND_APPWIDGET");
        boolean bound = false;
        try {
            for (int i = 0; i < 6 && !bound; i++) {
                bound = mgr.bindAppWidgetIdIfAllowed(id, new ComponentName(ctx, RadarWidget.class));
                if (!bound) Thread.sleep(3000); // the emulator's widget service can still be starting
            }
        } finally { ui.dropShellPermissionIdentity(); }
        if (!bound)
            throw new AssertionError("could not place the widget (bind not granted)");
        AppWidgetProviderInfo info = mgr.getAppWidgetInfo(id);
        File dir = new File(ctx.getExternalFilesDir(null), "shots");
        dir.mkdirs();
        // Moto G64 cells: about 90 x 120 dp each in a 4 x 5 grid.
        int[][] sizes = { {170, 170}, {416, 170}, {416, 365}, {200, 365}, {416, 420}, {416, 500}, {200, 520}, {416, 560}, {416, 624}, {200, 624} };
        ArrayList<SizeF> all = new ArrayList<>();
        for (int[] s : sizes) all.add(new SizeF(s[0], s[1]));
        float dens = ctx.getResources().getDisplayMetrics().density;
        RadarWidget.factorOverride = 1.28f; // act like the Moto launcher: it reports 1/1.28 of the real height
        for (int[] s : sizes) {
            Bundle o = new Bundle();
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, s[0]);
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, s[0]);
            int rep = Math.round(s[1] / 1.28f);
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, rep);
            o.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, rep);
            o.putParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, new ArrayList<>(Collections.singletonList(new SizeF(s[0], s[1]))));
            mgr.updateAppWidgetOptions(id, o);
            Thread.sleep(800);
            RadarWidget.drawAll(ctx); // throws if Android refuses the update
            int w = (int) (s[0] * dens), h = (int) (s[1] * dens);
            final AppWidgetHostView[] hv = new AppWidgetHostView[1];
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                hv[0] = host.createView(ctx, id, info);
                hv[0].setPadding(0, 0, 0, 0);
                FrameLayout parent = new FrameLayout(ctx);
                parent.addView(hv[0], new ViewGroup.LayoutParams(w, h));
                lay(parent, w, h);
            });
            Thread.sleep(1500);
            final Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            b.eraseColor(0xFFB3141B);
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                View p = (View) hv[0].getParent();
                lay(p, w, h);
                p.draw(new Canvas(b));
            });
            // The empty starting template has no hero number: fail if the real layout never arrived.
            View sent = hv[0].findViewById(R.id.sent);
            if (!(sent instanceof android.widget.ImageView) || ((android.widget.ImageView) sent).getDrawable() == null) throw new AssertionError("widget showed no stats at " + s[0] + "x" + s[1]);
            try (FileOutputStream f = new FileOutputStream(new File(dir, "host-" + s[0] + "x" + s[1] + ".png"))) { b.compress(Bitmap.CompressFormat.PNG, 100, f); }
        }
        host.deleteAppWidgetId(id);
    }

    static void lay(View v, int w, int h) {
        v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, w, h);
    }
}
