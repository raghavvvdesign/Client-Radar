package design.raghavvv.radar;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/** Home screen widget: today's Client Radar outreach numbers, a clock, and the envelope buddy. */
public class RadarWidget extends AppWidgetProvider {
    static final String APP = "https://client-radar-five.vercel.app";
    static final String REFRESH = "design.raghavvv.radar.REFRESH";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        reload(ctx);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (REFRESH.equals(intent.getAction())) reload(ctx);
        else super.onReceive(ctx, intent);
    }

    private void reload(Context ctx) {
        final Context app = ctx.getApplicationContext();
        draw(app); // show the last numbers right away
        final PendingResult done = goAsync();
        new Thread(() -> {
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(APP + "/api/widget").openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                if (c.getResponseCode() == 200) {
                    StringBuilder sb = new StringBuilder();
                    try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
                        String line;
                        while ((line = r.readLine()) != null) sb.append(line);
                    }
                    new JSONObject(sb.toString()); // only keep a reply that parses
                    SharedPreferences p = prefs(app);
                    p.edit().putString("json", sb.toString()).putBoolean("wink", !p.getBoolean("wink", false)).apply();
                }
            } catch (Exception ignored) {
                // keep showing the last good numbers
            } finally {
                draw(app);
                done.finish();
            }
        }).start();
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("radar", Context.MODE_PRIVATE);
    }

    static void draw(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, RadarWidget.class));
        if (ids.length == 0) return;
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget);
        SharedPreferences p = prefs(ctx);
        try {
            String raw = p.getString("json", null);
            if (raw != null) {
                JSONObject j = new JSONObject(raw);
                int sent = j.optInt("sentToday", 0), cap = Math.max(1, j.optInt("cap", 100));
                int pending = j.optInt("dueNow", 0) + j.optInt("later", 0);
                int replies = j.optInt("repliesToday", 0), ig = j.optInt("warmNew", 0);
                v.setTextViewText(R.id.sent, String.valueOf(sent));
                v.setTextViewText(R.id.cap, "/" + cap);
                v.setProgressBar(R.id.bar, 100, Math.max(3, Math.min(100, sent * 100 / cap)), false);
                v.setTextViewText(R.id.line1, pending + " pending · " + replies + (replies == 1 ? " reply" : " replies"));
                v.setTextViewText(R.id.line2, ig + " new IG leads");
                v.setContentDescription(R.id.sent, sent + " of " + cap + " emails sent today");
            }
        } catch (Exception ignored) { }
        v.setImageViewResource(R.id.mascot, p.getBoolean("wink", false) ? R.drawable.mascot_wink : R.drawable.mascot);

        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(APP));
        v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE));
        Intent refresh = new Intent(ctx, RadarWidget.class).setAction(REFRESH);
        v.setOnClickPendingIntent(R.id.refresh, PendingIntent.getBroadcast(ctx, 1, refresh, PendingIntent.FLAG_IMMUTABLE));
        mgr.updateAppWidget(ids, v);
    }
}
