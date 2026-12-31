package za.co.floravillas.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.net.Uri;

import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class AppTest {
    @Test
    public void opensAndStaysOpen() {
        try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
            assertTrue(app.getState().isAtLeast(Lifecycle.State.STARTED));
            app.recreate();
            assertTrue(app.getState().isAtLeast(Lifecycle.State.STARTED));
        }
    }

    @Test
    public void onlyOurOwnSiteOpensInside() {
        String host = MainActivity.HOST;
        assertTrue(MainActivity.ours(Uri.parse("https://" + host + "/admin.html")));
        assertTrue(MainActivity.ours(Uri.parse("https://www." + host + "/")));
        for (String url : new String[]{"http://" + host + "/", "https://" + host + ".evil.com/", "https://evil.com/" + host, "https://" + host + ":8443/", "https://" + host + "@evil.com/", "tel:0112145200"}) {
            assertFalse(url, MainActivity.ours(Uri.parse(url)));
        }
    }

    @Test
    public void onlyItsOwnPagesOpenInside() {
        String site = "https://" + MainActivity.HOST;
        assertTrue(MainActivity.inside(Uri.parse(site + BuildConfig.START)));
        assertTrue(MainActivity.inside(Uri.parse(site + "/sign-in.html")));
        assertTrue(MainActivity.inside(Uri.parse(site + "/api/bills/1/file")));
        for (String path : new String[]{"/", "/units.html", "/admin.html", "/admin-overview.html", "/setup.html"}) {
            assertFalse(path, MainActivity.inside(Uri.parse(site + path)));
        }
        assertFalse(MainActivity.inside(Uri.parse("https://evil.com/account.html")));
    }
}
