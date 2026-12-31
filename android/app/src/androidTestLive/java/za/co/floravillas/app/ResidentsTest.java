package za.co.floravillas.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;

import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ResidentsTest {
    private final Context app = ApplicationProvider.getApplicationContext();

    @Test
    public void opensOnlyOurOwnSite() throws Exception {
        Bundle data = app.getPackageManager().getActivityInfo(new ComponentName(app, LauncherActivity.class), PackageManager.GET_META_DATA).metaData;
        assertEquals("https://floravillas.co.za/account.html", data.getString("android.support.customtabs.trusted.DEFAULT_URL"));
        assertTrue(app.getString(R.string.asset_statements).contains("\"https://floravillas.co.za\""));
    }

    @Test
    public void startsWithoutClosing() throws Exception {
        for (Uri link : new Uri[]{null, Uri.parse("https://floravillas.co.za/moving.html")}) {
            Intent open = new Intent(app, LauncherActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (link != null) open.setAction(Intent.ACTION_VIEW).setData(link);
            app.startActivity(open);
            // A crash would end this test run.
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            Thread.sleep(3000);
        }
    }
}
