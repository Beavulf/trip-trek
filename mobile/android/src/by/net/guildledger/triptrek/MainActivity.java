package by.net.guildledger.triptrek;

import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.*;
import android.content.res.AssetManager;
import java.io.IOException;
import java.util.Collections;

/** Встроенный план работает с теми же cookie, что и полный режим. Пароли в Java не попадают. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = BuildConfig.ORIGIN;
    private static final String HOME = ORIGIN + "/__triptrek_mobile__/";
    private WebView web;
    private PhotoPicker picker;
    private SharedIdea sharedIdea;
    private ForegroundLocation location;
    private WalkBridge walk;
    private boolean resumed;
    private LinearLayout shell, toolbar;
    private TextView error;
    private ProgressBar progress;
    private boolean failed, reported, showingFull;
    private boolean fullDark = true;
    private int bg, ink, accent;

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private static boolean trusted(Uri uri) {
        return uri != null && uri.isHierarchical() && uri.getUserInfo() == null &&
            (uri.getScheme() + "://" + uri.getEncodedAuthority()).equals(ORIGIN);
    }
    private static boolean home(String url) {
        return url != null && (url.equals(HOME) || url.startsWith(HOME + "#"));
    }
    private boolean fullRoot() {
        if (!resumed || !showingFull || failed || isFinishing() || isDestroyed()) return false;
        String url = web.getUrl();
        Uri uri = url == null ? null : Uri.parse(url);
        return trusted(uri) && "/".equals(uri.getEncodedPath());
    }

    private void palette() {
        boolean night = showingFull ? fullDark : (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        bg = night ? 0xff191715 : 0xfffff9f2;
        ink = night ? 0xfffff6ed : 0xff2e211c;
        accent = night ? 0xffff9766 : 0xffa6360c;
        if (shell != null) {
            if (Build.VERSION.SDK_INT >= 30 && getWindow().getInsetsController() != null) {
                int bars = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                getWindow().getInsetsController().setSystemBarsAppearance(night ? 0 : bars, bars);
            }
            shell.setBackgroundColor(bg);
            toolbar.setBackgroundColor(bg);
            web.setBackgroundColor(bg);
            error.setBackgroundColor(bg);
            error.setTextColor(ink);
            for (int i = 0; i < toolbar.getChildCount(); i++)
                ((TextView) toolbar.getChildAt(i)).setTextColor(accent);
        }
    }

    private TextView action(String label, View.OnClickListener listener) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setAllCaps(false);
        b.setText(label);
        b.setTextSize(15);
        b.setTextColor(accent);
        b.setOnClickListener(listener);
        return b;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        palette();
        picker = new PhotoPicker(this);
        shell = new LinearLayout(this);
        shell.setOrientation(LinearLayout.VERTICAL);
        toolbar = new LinearLayout(this);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.addView(action("‹  В дорогу", v -> local()), new LinearLayout.LayoutParams(0, -1, 1));
        toolbar.addView(action("Обновить", v -> {
            if (web.getUrl() != null && trusted(Uri.parse(web.getUrl()))) web.reload();
        }), new LinearLayout.LayoutParams(0, -1, 1));
        toolbar.setVisibility(View.GONE);
        shell.addView(toolbar, -1, dp(48));
        FrameLayout content = new FrameLayout(this);
        shell.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
        // Старый service worker перехватывает все навигации и вызывает fetch.
        // Оба пути запроса получают один файл по штатному адресу приложения.
        ServiceWorkerController.getInstance().setServiceWorkerClient(
                new PackagedPage(getApplicationContext().getAssets()));
        web = new WebView(this);
        // Локальные карточки простые. Для них не ждём инициализацию GPU
        // WebView при холодном старте. Карта и галерея используют штатный слой.
        web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        content.addView(web, -1, -1);
        error = new TextView(this);
        error.setGravity(Gravity.CENTER);
        error.setPadding(dp(30),dp(30),dp(30),dp(30));
        error.setTextSize(17);
        error.setText("Не удалось открыть TripTrek\n\nПроверьте связь и нажмите «Обновить». Сохранённые маршруты доступны в разделе «В дорогу».");
        error.setVisibility(View.GONE);
        content.addView(error,-1,-1);
        progress = new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        progress.setVisibility(View.INVISIBLE);
        content.addView(progress,-1,dp(3));
        palette();
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            shell.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(shell);
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        location = new ForegroundLocation(this, this::fullRoot);
        walk = new WalkBridge(this, web, this::fullRoot);
        sharedIdea = new SharedIdea(this, web, this::fullRoot);
        setup();
        local();
        if (state == null) sharedIdea.offer(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        sharedIdea.offer(intent);
    }

    private void setup() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUserAgentString(s.getUserAgentString() + " TripTrekNative/1 TripTrekWalk/1 TripTrekAndroid/" + BuildConfig.VERSION_CODE);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                location.ask(origin, callback);
            }
            @Override public void onGeolocationPermissionsHidePrompt() {
                location.hide();
            }
            @Override public void onProgressChanged(WebView view,int value) {
                progress.setProgress(value);
                if (value >= 100 && reported) progress.setVisibility(View.INVISIBLE);
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                String url = view.getUrl();
                if (url == null || !trusted(Uri.parse(url)) || home(url)) return false;
                picker.open(cb,params);
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (req.isForMainFrame() && HOME.equals(uri.toString())) return PackagedPage.read(getAssets());
                if (req.isForMainFrame() && !trusted(uri)) return unavailable();
                return null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req) {
                if (walk.intercept(req)) return true;
                if (!req.isForMainFrame()) return false;
                Uri uri = req.getUrl();
                if (showingFull && home(uri.toString())) { local(); return true; }
                // Только явное нажатие на ссылку релиза в полном режиме.
                // Будущие версии используют тот же путь и новый номер сборки.
                boolean download = "/api/android/download".equals(uri.getEncodedPath());
                if (download) {
                    String page = view.getUrl();
                    String query = uri.getEncodedQuery();
                    if (!showingFull || page == null || home(page) || !trusted(Uri.parse(page))
                            || !trusted(uri) || !req.hasGesture() || req.isRedirect() || !"GET".equals(req.getMethod())
                            || query == null || !query.matches("version=[1-9][0-9]{0,9}") || uri.getFragment() != null)
                        return true;
                } else if (trusted(uri)) return false;
                picker.cancel();
                if (req.hasGesture() && (download || "https".equals(uri.getScheme()) || "tel".equals(uri.getScheme()) || "mailto".equals(uri.getScheme()))) {
                    try {
                        Intent external = new Intent("tel".equals(uri.getScheme()) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, uri);
                        external.addCategory(Intent.CATEGORY_BROWSABLE);
                        startActivity(external);
                    } catch (RuntimeException e) {
                        Toast.makeText(MainActivity.this,"На устройстве нет приложения для этой ссылки",Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                walk.close();
                picker.cancel();
                location.cancel();
                failed=false;
                error.setVisibility(View.GONE);
                showingFull=!home(url);
                web.setLayerType(showingFull ? View.LAYER_TYPE_NONE : View.LAYER_TYPE_SOFTWARE, null);
                palette();
                toolbar.setVisibility(showingFull ? View.VISIBLE : View.GONE);
                if (showingFull || !reported) progress.setVisibility(View.VISIBLE);
            }
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                // Переход на профиль и выход могут обойти onPageStarted внутри SPA.
                Uri page = url == null ? null : Uri.parse(url);
                if (!trusted(page) || !"/".equals(page.getEncodedPath())) walk.close();
            }
            @Override public void onPageFinished(WebView view,String url) {
                if (HOME.equals(url)) view.clearHistory();
                if (showingFull && url != null && trusted(Uri.parse(url))) {
                    view.evaluateJavascript("document.documentElement.classList.contains('dark')", result -> {
                        if (!showingFull || !url.equals(view.getUrl()) || isDestroyed()) return;
                        fullDark = "true".equals(result);
                        palette();
                    });
                }
                if (!reported && !failed && home(url)) {
                    view.postVisualStateCallback(1, new WebView.VisualStateCallback() {
                        @Override public void onComplete(long id) {
                            if (isDestroyed() || reported) return;
                            reported=true;
                            if (!showingFull) progress.setVisibility(View.INVISIBLE);
                            reportFullyDrawn();
                        }
                    });
                    return;
                }
                progress.setVisibility(View.INVISIBLE);
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest req, WebResourceError why) {
                if (!req.isForMainFrame()) return;
                walk.close();
                failed=true;
                error.setVisibility(View.VISIBLE);
                toolbar.setVisibility(View.VISIBLE);
                progress.setVisibility(View.INVISIBLE);
            }
        });
    }
    private static WebResourceResponse unavailable() {
        return new WebResourceResponse("text/plain","utf-8",403,"Forbidden",Collections.emptyMap(),null);
    }
    private static final class PackagedPage extends ServiceWorkerClient {
        private final AssetManager assets;
        PackagedPage(AssetManager assets) { this.assets=assets; }
        static WebResourceResponse read(AssetManager assets) {
            try {
                return new WebResourceResponse("text/html","utf-8",200,"OK",
                        Collections.singletonMap("Cache-Control","no-store"),assets.open("index.html"));
            } catch (IOException e) { return unavailable(); }
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
            return "GET".equals(request.getMethod()) && HOME.equals(request.getUrl().toString())
                    ? read(assets) : null;
        }
    }
    private void local() {
        walk.close();
        picker.cancel();
        sharedIdea.clear();
        location.cancel();
        web.loadUrl(HOME);
    }
    private void back() {
        if (failed || (showingFull && !web.canGoBack())) { local(); return; }
        if (showingFull) {
            WebBackForwardList list = web.copyBackForwardList();
            WebHistoryItem previous = list.getItemAtIndex(list.getCurrentIndex() - 1);
            if (previous != null && home(previous.getUrl())) { local(); return; }
        }
        if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
    }
    @Override public void onBackPressed(){ back(); }
    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        palette();
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        picker.result(requestCode,resultCode,data);
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(code, permissions, grants);
        location.result(code, grants);
        walk.result(code, grants);
    }
    @Override protected void onResume() {
        super.onResume();
        resumed=true;
        if(web!=null) web.onResume();
        location.resume();
        walk.resume();
    }
    @Override protected void onPause() {
        resumed=false;
        if (web!=null) web.onPause();
        CookieManager.getInstance().flush();
        super.onPause();
    }
    @Override protected void onDestroy() {
        walk.close();
        location.cancel();
        sharedIdea.clear();
        picker.cancel();
        if (web!=null) {
            ((ViewGroup)web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
