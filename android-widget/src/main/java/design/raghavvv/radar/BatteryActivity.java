package design.raghavvv.radar;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;

/** Asks Android once to let the widget refresh in the background, then opens Client Radar. */
public class BatteryActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        RadarWidget.prefs(this).edit().putBoolean("askedBattery", true).apply();
        try {
            startActivityForResult(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())), 1);
        } catch (Exception e) { done(); }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) { done(); }

    void done() {
        RadarWidget.draw(this); // the next tap opens Client Radar
        SyncJob.schedule(this);
        finish();
    }
}
