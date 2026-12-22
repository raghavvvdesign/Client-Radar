package design.raghavvv.radar;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;

/** Opened only when Android wants one yes for an update: it asks, then the widget goes back to updating quietly. */
public class UpdateActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (!getPackageManager().canRequestPackageInstalls()) {
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            finish();
            return;
        }
        String url = RadarWidget.prefs(this).getString("update", null);
        if (url == null) { finish(); return; }
        RadarWidget.prefs(this).edit().remove("needsTap").apply();
        new Thread(() -> {
            try { RadarWidget.install(getApplicationContext(), url, true); } catch (Exception ignored) { }
            // stay on screen briefly so Android may show its question
            try { Thread.sleep(6000); } catch (InterruptedException ignored) { }
            runOnUiThread(this::finish);
        }).start();
    }
}
