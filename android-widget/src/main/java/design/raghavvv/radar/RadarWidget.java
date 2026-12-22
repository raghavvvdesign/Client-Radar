package design.raghavvv.radar;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Home screen widget: today's Client Radar outreach numbers, a clock, and the envelope buddy. */
public class RadarWidget extends AppWidgetProvider {
    static final String APP = "https://client-radar-five.vercel.app";
    static final String REFRESH = "design.raghavvv.radar.REFRESH";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        reload(ctx);
        SyncJob.schedule(ctx);
    }

    @Override
    public void onDisabled(Context ctx) {
        SyncJob.cancel(ctx);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (REFRESH.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) { reload(ctx); SyncJob.schedule(ctx); }
        else if (INSTALLED.equals(a)) installed(ctx.getApplicationContext(), intent);
        else super.onReceive(ctx, intent);
    }

    private void reload(Context ctx) {
        final Context app = ctx.getApplicationContext();
        draw(app); // show the last numbers right away
        final PendingResult done = goAsync();
        new Thread(() -> {
            try { sync(app); } finally { done.finish(); }
        }).start();
    }

    /** Fetches fresh numbers, installs any newer build, and redraws. Runs off the main thread. */
    static void sync(Context app) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(APP + "/api/widget?v=" + version(app) + "&size=" + sizes(app)).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            if (c.getResponseCode() == 200) {
                StringBuilder sb = new StringBuilder();
                try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) {
                    String line;
                    while ((line = r.readLine()) != null) sb.append(line);
                }
                new JSONObject(sb.toString()); // only keep a reply that parses
                prefs(app).edit().putString("json", sb.toString()).apply();
            }
            checkForUpdate(app);
        } catch (Exception ignored) {
            // keep showing the last good numbers
        } finally {
            draw(app);
        }
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("radar", Context.MODE_PRIVATE);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        draw(ctx.getApplicationContext());
    }

    /** The numbers from the last good reply. */
    static final class Stats {
        int sent, cap = 100, pending, replies, ig, due, later, followups, bounced, leadsToday, repliesWeek;
        boolean autopilot;
        String lastRun;
        int[] week = new int[0];
        String[] days = new String[0];
        boolean ok;
    }

    static Stats stats(Context ctx) {
        Stats st = new Stats();
        try {
            String raw = prefs(ctx).getString("json", null);
            if (raw == null) return st;
            JSONObject j = new JSONObject(raw);
            st.sent = j.optInt("sentToday", 0);
            st.cap = Math.max(1, j.optInt("cap", 100));
            st.pending = j.optInt("dueNow", 0) + j.optInt("later", 0);
            st.replies = j.optInt("repliesToday", 0);
            st.ig = j.optInt("warmNew", 0);
            st.due = j.optInt("dueNow", 0);
            st.later = j.optInt("later", 0);
            st.followups = j.optInt("followups", 0);
            st.bounced = j.optInt("bouncedToday", 0);
            st.leadsToday = j.optInt("leadsToday", 0);
            st.repliesWeek = j.optInt("repliesWeek", 0);
            st.autopilot = j.optBoolean("autopilot", false);
            st.lastRun = j.isNull("lastRun") ? null : j.optString("lastRun", null);
            JSONArray w = j.optJSONArray("week");
            if (w != null) {
                int n = Math.min(7, w.length()), off = w.length() - n;
                st.week = new int[n];
                st.days = new String[n];
                for (int i = 0; i < n; i++) {
                    JSONObject d = w.getJSONObject(off + i);
                    st.week[i] = d.optInt("sent", 0);
                    String day = d.optString("day", "");
                    st.days[i] = day.length() > 3 ? day.substring(0, 3) : day;
                }
            }
            st.ok = true;
        } catch (Exception ignored) { }
        return st;
    }

    static void draw(Context ctx) {
        try { drawAll(ctx); } catch (Throwable e) {
            report(ctx, "draw", e);
            // Never leave the empty template: fall back to one plain layout.
            try {
                AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
                Stats st = stats(ctx);
                for (int id : mgr.getAppWidgetIds(new ComponentName(ctx, RadarWidget.class))) mgr.updateAppWidget(id, wide(ctx, st));
            } catch (Throwable e2) { report(ctx, "fallback", e2); }
        }
    }

    /** The sizes the launcher says the widget has (dp), so the layouts can be tuned to this phone. */
    static String sizes(Context ctx) {
        StringBuilder sb = new StringBuilder();
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            for (int id : mgr.getAppWidgetIds(new ComponentName(ctx, RadarWidget.class))) {
                Bundle o = mgr.getAppWidgetOptions(id);
                sb.append(o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)).append('-').append(o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH))
                  .append('x').append(o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)).append('-').append(o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT))
                  .append("_d").append(ctx.getResources().getDisplayMetrics().density).append("_f").append(ctx.getResources().getConfiguration().fontScale).append(',');
            }
        } catch (Exception ignored) { }
        return sb.toString();
    }

    static int version(Context ctx) {
        try { return (int) ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).getLongVersionCode(); } catch (Exception e) { return 0; }
    }

    /** Sends the error text (no personal data) to Client Radar's log, so a fault on the phone can be seen and fixed. */
    static void report(Context ctx, String where, Throwable e) {
        android.util.Log.e("Radar", where, e);
        final String msg = where + ": " + android.util.Log.getStackTraceString(e);
        final Context app = ctx.getApplicationContext();
        new Thread(() -> {
            try {
                String q = java.net.URLEncoder.encode(msg.length() > 1500 ? msg.substring(0, 1500) : msg, "UTF-8");
                HttpURLConnection c = (HttpURLConnection) new URL(APP + "/api/widget?v=" + version(app) + "&sdk=" + Build.VERSION.SDK_INT + "&err=" + q).openConnection();
                c.setConnectTimeout(8000);
                c.getResponseCode();
            } catch (Exception ignored) { }
        }).start();
    }

    static void drawAll(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, RadarWidget.class));
        Stats st = stats(ctx);
        synchronized (CACHE) { CACHE.clear(); }
        for (int id : ids) {
            Bundle o = mgr.getAppWidgetOptions(id);
            if (Build.VERSION.SDK_INT >= 31) {
                // The launcher picks the layout that fits each size as the person resizes.
                Map<SizeF, RemoteViews> m = new HashMap<>();
                m.put(new SizeF(150f, 110f), small(ctx, st));
                m.put(new SizeF(250f, 110f), wide(ctx, st));
                int wide = Math.max(250, o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 280));
                // The week chart only comes in when the widget is tall enough to show it whole.
                // Tall sizes: the week chart is drawn to fill the room left under the numbers, in steps,
                // so there is no empty band and the chart is never cut. Very tall adds the pipeline rows.
                for (int h : new int[] { 330, 370, 420, 470, 530 }) {
                    int c = Math.min(170, h - 322);
                    m.put(new SizeF(150f, h), large(ctx, st, 200, c, false));
                    m.put(new SizeF(250f, h), large(ctx, st, wide, c, false));
                }
                for (int h : new int[] { 600, 660 }) {
                    int c = Math.min(170, h - 537);
                    m.put(new SizeF(150f, h), large(ctx, st, 200, c, true));
                    m.put(new SizeF(250f, h), large(ctx, st, wide, c, true));
                }
                mgr.updateAppWidget(id, new RemoteViews(m));
            } else {
                int w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
                int h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110);
                mgr.updateAppWidget(id, h >= 330 ? large(ctx, st, w, Math.min(170, h - (h >= 600 ? 537 : 322)), h >= 600) : w < 250 ? small(ctx, st) : wide(ctx, st));
            }
        }
    }

    static final String LATEST = "https://github.com/raghavvvdesign/Client-Radar/releases/latest/download/";
    static final String INSTALLED = "design.raghavvv.radar.INSTALLED";

    /** Looks for a newer build on GitHub and installs it quietly in the background. */
    static void checkForUpdate(Context ctx) {
        try {
            // A plain file on GitHub's download servers: no API rate limit, which phone networks often hit.
            HttpURLConnection c = (HttpURLConnection) new URL(LATEST + "version.txt").openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            if (c.getResponseCode() != 200) return;
            String body;
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream()))) { body = r.readLine(); }
            int latest = Integer.parseInt(body.trim());
            long mine = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).getLongVersionCode();
            SharedPreferences p = prefs(ctx);
            if (latest <= mine) { p.edit().remove("update").remove("needsTap").apply(); return; }
            String url = "https://github.com/raghavvvdesign/Client-Radar/releases/download/radar-widget-" + latest + "/radar-widget.apk";
            p.edit().putString("update", url).apply();
            install(ctx, url, false);
        } catch (Exception e) { report(ctx, "checkForUpdate", e); }
    }

    /** Downloads the build and hands it to Android's installer as an update of this app. */
    static void install(Context ctx, String url, boolean fromScreen) throws Exception {
        PackageInstaller pi = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(true);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            try (InputStream in = c.getInputStream(); OutputStream out = s.openWrite("radar.apk", 0, -1)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            Intent done = new Intent(ctx, RadarWidget.class).setAction(INSTALLED).putExtra("fromScreen", fromScreen);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(ctx, 3, done, flags).getIntentSender());
        }
    }

    static void installed(Context ctx, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status != PackageInstaller.STATUS_SUCCESS)
            report(ctx, "update", new Exception("installer status " + status + ": " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)));
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (intent.getBooleanExtra("fromScreen", false) && confirm != null) {
                ctx.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } else {
                // Android wants one yes for this update: the next tap on the widget asks for it.
                prefs(ctx).edit().putBoolean("needsTap", true).apply();
                draw(ctx);
            }
        }
    }

    static void taps(Context ctx, RemoteViews v) {
        SharedPreferences p = prefs(ctx);
        android.os.PowerManager pm = (android.os.PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        boolean free = pm == null || pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        // A tap always opens Client Radar. Updates install on their own.
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(APP));
        v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(ctx, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    static String repliesText(int r) { return r + (r == 1 ? " reply" : " replies"); }

    /** Widgets can't use an app's own fonts, so brand text is drawn as a picture in that font. */
    static Typeface font(Context ctx, String file) {
        try { return Typeface.createFromAsset(ctx.getAssets(), file); } catch (Exception e) { return Typeface.DEFAULT; }
    }

    static final Map<String, Bitmap> CACHE = new HashMap<>();

    static Bitmap words(Context ctx, String text, String file, float sp, int color) {
        String key = text + "|" + file + "|" + sp + "|" + color;
        synchronized (CACHE) {
            Bitmap hit = CACHE.get(key);
            if (hit != null) return hit;
        }
        Bitmap b = drawWords(ctx, text, file, sp, color);
        synchronized (CACHE) { CACHE.put(key, b); }
        return b;
    }

    static Bitmap drawWords(Context ctx, String text, String file, float sp, int color) {
        return drawWordsAt(ctx, text, file, sp * ctx.getResources().getDisplayMetrics().scaledDensity, color);
    }

    static Bitmap drawWordsAt(Context ctx, String text, String file, float px, int color) {
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setTypeface(font(ctx, file));
        p.setTextSize(px);
        p.setColor(color);
        Paint.FontMetrics fm = p.getFontMetrics();
        int w = Math.max(1, (int) Math.ceil(p.measureText(text))), h = Math.max(1, (int) Math.ceil(fm.descent - fm.ascent));
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        new Canvas(b).drawText(text, 0, -fm.ascent, p);
        return b;
    }

    static final String GOTHIC = "league_gothic.ttf", MONO = "pt_mono.ttf";
    static final int GREY = 0xFFBDBDBD, PINK = 0xFFFF4FA3;

    static void hero(Context ctx, RemoteViews v, Stats st, float sp) {
        v.setImageViewBitmap(R.id.sent, words(ctx, st.ok ? String.valueOf(st.sent) : "–", GOTHIC, sp, PINK));
        if (st.ok) v.setContentDescription(R.id.sent, st.sent + " of " + st.cap + " emails sent today");
    }

    static RemoteViews small(Context ctx, Stats st) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_small);
        v.setImageViewBitmap(R.id.lbl, words(ctx, "SENT TODAY", MONO, 11, GREY));
        hero(ctx, v, st, 44);
        if (st.ok) {
            v.setTextViewText(R.id.cap, "/" + st.cap);
            v.setTextViewText(R.id.line1, st.pending + " pending");
        }
        taps(ctx, v);
        return v;
    }

    static RemoteViews wide(Context ctx, Stats st) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget);
        v.setImageViewBitmap(R.id.lbl, words(ctx, "EMAILS SENT TODAY", MONO, 12, GREY));
        hero(ctx, v, st, 50);
        if (st.ok) {
            v.setTextViewText(R.id.cap, "/" + st.cap);
            v.setProgressBar(R.id.bar, 100, Math.max(3, Math.min(100, st.sent * 100 / st.cap)), false);
            v.setTextViewText(R.id.line1, st.pending + " pending · " + repliesText(st.replies));
            v.setTextViewText(R.id.line2, st.ig + " new IG leads");
        }
        taps(ctx, v);
        return v;
    }

    static RemoteViews large(Context ctx, Stats st, int widthDp, int chartDp, boolean extra) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_large);
        v.setImageViewBitmap(R.id.title, words(ctx, widthDp >= 250 ? "EMAILS SENT TODAY · MAX " + st.cap : "SENT TODAY", MONO, 12, GREY));
        hero(ctx, v, st, 56);
        if (st.ok) {
            v.setProgressBar(R.id.bar, 100, Math.max(3, Math.min(100, st.sent * 100 / st.cap)), false);
            v.setTextViewText(R.id.pending, String.valueOf(st.pending));
            v.setTextViewText(R.id.replies, String.valueOf(st.replies));
            v.setTextViewText(R.id.ig, String.valueOf(st.ig));
            if (extra) {
                v.setViewVisibility(R.id.more, android.view.View.VISIBLE);
                v.setImageViewBitmap(R.id.moreLbl, words(ctx, "PIPELINE", MONO, 12, GREY));
                v.setTextViewText(R.id.due, String.valueOf(st.due));
                v.setTextViewText(R.id.later, String.valueOf(st.later));
                v.setTextViewText(R.id.followups, String.valueOf(st.followups));
                v.setTextViewText(R.id.bounced, String.valueOf(st.bounced));
                v.setTextViewText(R.id.leadsToday, String.valueOf(st.leadsToday));
                v.setTextViewText(R.id.repliesWeek, String.valueOf(st.repliesWeek));
                v.setViewVisibility(R.id.foot, android.view.View.VISIBLE);
                v.setTextViewText(R.id.foot, "Autopilot " + (st.autopilot ? "on" : "off") + (st.lastRun != null ? " · last run " + clock(ctx, st.lastRun) : ""));
            }
            if (st.week.length > 0 && chartDp >= 48) v.setImageViewBitmap(R.id.chart, chart(ctx, st, widthDp - 62, chartDp));
            else v.setViewVisibility(R.id.chart, android.view.View.GONE);
        }
        taps(ctx, v);
        return v;
    }

    static String clock(Context ctx, String iso) {
        try {
            java.time.Instant t = java.time.Instant.parse(iso);
            java.time.format.DateTimeFormatter f = java.time.format.DateTimeFormatter.ofPattern(
                    android.text.format.DateFormat.is24HourFormat(ctx) ? "H:mm" : "h:mm a").withZone(java.time.ZoneId.systemDefault());
            return f.format(t);
        } catch (Exception e) { return ""; }
    }

    /** Pink capsule bars for the last 7 days, today brightest, with day names under them. */
    static Bitmap chart(Context ctx, Stats st, int widthDp, int chartDp) {
        String key = "chart|" + widthDp + "|" + chartDp;
        synchronized (CACHE) {
            Bitmap hit = CACHE.get(key);
            if (hit != null) return hit;
        }
        Bitmap b = drawChart(ctx, st, widthDp, chartDp);
        synchronized (CACHE) { CACHE.put(key, b); }
        return b;
    }

    static Bitmap drawChart(Context ctx, Stats st, int widthDp, int chartDp) {
        // The widget scales this picture to fit the room left.
        float d = Math.min(2.6f, ctx.getResources().getDisplayMetrics().density); // capped, and no transparency (RGB_565) keeps the picture light
        // The "SENT THIS WEEK" label is part of the picture, so label and bars always scale together.
        Bitmap lbl = drawWordsAt(ctx, "SENT THIS WEEK", MONO, 12 * d, GREY);
        int lh = lbl.getHeight() + (int) (8 * d);
        int w = Math.max(100, (int) (widthDp * d)), h = lh + (int) (chartDp * d);
        Bitmap b = Bitmap.createBitmap(w, h, Bitmap.Config.RGB_565);
        Canvas c = new Canvas(b);
        c.drawColor(0xFF1E1E1E); // the card colour
        c.drawBitmap(lbl, 0, 0, null);
        Paint bar = new Paint(Paint.ANTI_ALIAS_FLAG), text = new Paint(Paint.ANTI_ALIAS_FLAG);
        text.setColor(0xFFBDBDBD);
        text.setTextSize(11 * d);
        text.setTextAlign(Paint.Align.CENTER);
        text.setTypeface(font(ctx, MONO));
        int n = st.week.length, max = 1;
        for (int x : st.week) max = Math.max(max, x);
        float slot = (float) w / n, bw = Math.min(slot * 0.6f, 28 * d), base = h - 18 * d, top = lh + 4 * d;
        for (int i = 0; i < n; i++) {
            float cx = slot * i + slot / 2, bh = Math.max(4 * d, (base - top) * st.week[i] / max);
            bar.setColor(i == n - 1 ? 0xFFFF4FA3 : 0xFF6E2A4C);
            if (st.week[i] > 0 || i == n - 1) c.drawRoundRect(new RectF(cx - bw / 2, base - bh, cx + bw / 2, base), bw / 2, bw / 2, bar);
            String label = st.days[i];
            if (text.measureText(label) > slot * 0.9f) label = label.substring(0, Math.min(1, label.length()));
            c.drawText(label, cx, h - 3 * d, text);
        }
        return b;
    }
}
