package za.co.floravillas.app;

import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.File;
import java.util.Set;

/** The Flora Villas website as an app, with a meter reader that works on the phone itself. */
public class MainActivity extends ComponentActivity {
    static final String HOST = BuildConfig.HOST;
    private static final String START = "https://" + HOST + "/account.html";
    private static final Set<String> ORIGINS = Set.of("https://" + HOST, "https://www." + HOST);

    private final MeterReader reader = new MeterReader();
    private WebView web;
    private View offline;
    private ValueCallback<Uri[]> waiting;
    private Uri photo;

    private final ActivityResultLauncher<Uri> camera = registerForActivityResult(new ActivityResultContracts.TakePicture(),
            taken -> answer(taken && photo != null ? new Uri[]{photo} : null));
    private final ActivityResultLauncher<Intent> files = registerForActivityResult(new ActivityResultContracts.StartActivityForResult(),
            result -> answer(chosen(result.getResultCode(), result.getData())));

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        offline = offlineView();
        FrameLayout page = new FrameLayout(this);
        page.setBackgroundColor(getColor(R.color.page));
        page.addView(web);
        page.addView(offline);
        setContentView(page);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        WindowCompat.getInsetsController(getWindow(), page).setAppearanceLightStatusBars(!night);
        WindowCompat.getInsetsController(getWindow(), page).setAppearanceLightNavigationBars(!night);
        ViewCompat.setOnApplyWindowInsetsListener(page, (view, insets) -> {
            Insets edge = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, agent, disposition, type, length) -> download(url, disposition, type));
        // Only our own pages can use the meter reader.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "FloraScan", ORIGINS, (view, message, origin, mainFrame, reply) -> scan(message.getData(), reply));
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else finish();
            }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(START);
    }

    static boolean ours(Uri uri) {
        return "https".equals(uri.getScheme()) && uri.getHost() != null && ORIGINS.contains("https://" + uri.getHost()) && uri.getPort() == -1;
    }

    private void scan(String base64, JavaScriptReplyProxy reply) {
        Bitmap image = null;
        try {
            byte[] bytes = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
            image = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException ignored) {
            // Not a photo: the page gets the same answer as for a photo without text.
        }
        if (image == null) {
            reply.postMessage("{\"lines\":[]}");
            return;
        }
        reader.read(image).addOnCompleteListener(task -> reply.postMessage(task.isSuccessful() ? task.getResult() : "{\"lines\":[]}"));
    }

    private void open(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_LONG).show();
        }
    }

    /** PDF bills. The sign-in cookie goes along, and only to our own site. */
    private void download(String url, String disposition, String type) {
        Uri uri = Uri.parse(url);
        if (!ours(uri)) return;
        DownloadManager.Request request = new DownloadManager.Request(uri);
        String cookie = CookieManager.getInstance().getCookie(url);
        if (cookie != null) request.addRequestHeader("Cookie", cookie);
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        String name = URLUtil.guessFileName(url, disposition, type);
        if (android.os.Build.VERSION.SDK_INT >= 29) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
        else request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
        getSystemService(DownloadManager.class).enqueue(request);
        Toast.makeText(this, R.string.saving, Toast.LENGTH_SHORT).show();
    }

    private void answer(Uri[] uris) {
        if (waiting != null) waiting.onReceiveValue(uris);
        waiting = null;
    }

    private static Uri[] chosen(int code, Intent data) {
        if (code == RESULT_OK && data != null && data.getClipData() != null) {
            Uri[] many = new Uri[data.getClipData().getItemCount()];
            for (int i = 0; i < many.length; i++) many[i] = data.getClipData().getItemAt(i).getUri();
            return many;
        }
        return WebChromeClient.FileChooserParams.parseResult(code, data);
    }

    private View offlineView() {
        TextView text = new TextView(this);
        text.setText(R.string.offline);
        text.setTextColor(getColor(R.color.ink));
        text.setTextSize(18);
        text.setGravity(Gravity.CENTER);
        Button again = new Button(this);
        again.setText(R.string.again);
        again.setAllCaps(false);
        again.setOnClickListener(v -> {
            offline.setVisibility(View.GONE);
            web.reload();
        });
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(getColor(R.color.page));
        int space = Math.round(32 * getResources().getDisplayMetrics().density);
        box.setPadding(space, space, space, space);
        box.addView(text);
        box.addView(again, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        box.setVisibility(View.GONE);
        return box;
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (ours(request.getUrl())) return false;
            if (request.isForMainFrame()) open(request.getUrl()); // other sites, email and phone links
            return request.isForMainFrame();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) offline.setVisibility(View.VISIBLE);
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // The phone ran out of memory for the page: open it again instead of closing the app.
            finish();
            startActivity(new Intent(MainActivity.this, MainActivity.class));
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            answer(null);
            waiting = callback;
            try {
                if (params.isCaptureEnabled() && new Intent(MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(getPackageManager()) != null) {
                    File folder = new File(getCacheDir(), "photos");
                    if (!folder.isDirectory() && !folder.mkdirs()) throw new ActivityNotFoundException();
                    // One file is reused, so that photos do not pile up on the phone.
                    photo = FileProvider.getUriForFile(MainActivity.this, BuildConfig.APPLICATION_ID + ".photos", new File(folder, "meter.jpg"));
                    camera.launch(photo);
                } else {
                    files.launch(params.createIntent());
                }
            } catch (ActivityNotFoundException e) {
                answer(null);
                Toast.makeText(MainActivity.this, R.string.no_app, Toast.LENGTH_LONG).show();
            }
            return true;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        answer(null);
        reader.close();
        web.destroy();
        super.onDestroy();
    }
}
