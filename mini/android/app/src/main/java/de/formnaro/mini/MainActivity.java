package de.formnaro.mini;

import android.app.*;
import android.os.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.text.InputFilter;
import android.text.InputType;
import android.view.ContextThemeWrapper;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.webkit.*;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.net.Uri;
import android.util.Base64;
import android.util.AtomicFile;
import androidx.webkit.*;
import org.json.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

/** Offline host. Only the bundled main frame may call the native file bridge. */
public class MainActivity extends Activity {
    private static final int PC_QR_REQUEST = 42;
    private static final int PC_CAMERA_PERMISSION = 43;
    private static final String MARKER_CAM_PACKAGE = "com.formnaro.markercam";
    private Pending pcQr;
    private static final String ORIGIN="https://appassets.androidplatform.net";
    private static final String CUTOUT_PACKAGE = "com.formnaro.cutout";
    private static final int PROJECT=32*1024*1024, STL=25*1024*1024, SKETCH=8*1024*1024, STEP=30*1024*1024;
    private static final int STEP_IMPORT_BYTES=40*1024*1024;
    private static final String CAD_RECOVERY="cad-recovery";
    // Matches the CAD worker's serialized project limit, independent of SAF.
    private static final int CAD_RECOVERY_BYTES=50*1024*1024;
    private WebView web;
    private LinearLayout startupPanel;
    private TextView startupMessage;
    private Button startupRetry;
    private final Runnable startupTimeout = () -> {
        startupMessage.setText("Formnaro lädt länger als erwartet.");
        startupRetry.setVisibility(View.VISIBLE);
    };
    private SamsungPenSetup penSetup;
    private final int[] webScreenPosition = new int[2];
    private final TabletSketchTouch sketchTouch = new TabletSketchTouch(this::reportPenProximity, this::undoWithPenButton, this::reportPenDrag);
    private TabletFnpackFiles packages;
    private TabletRecentFiles recentFiles;
    private TabletAiVault aiVault;
    private TabletChatGptLogin chatGptLogin;
    private TabletAiClient aiClient;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private final ExecutorService network=Executors.newSingleThreadExecutor();
    private final ExecutorService ai=Executors.newFixedThreadPool(6, task -> {
        Thread thread = new Thread(task, "formnaro-ai");
        thread.setDaemon(true);
        return thread;
    });
    private TabletPcTransfer pcTransfer;
    private MarkerCamReceiveSetup markerCamReceive;
    private final Handler markerCamHandler = new Handler(Looper.getMainLooper());
    // Owned by the file executor. A new share replaces any undelivered image.
    private JSONObject sharedSketchPhoto;
    private Pending picker;
    private Pending sketchPhotoRead;
    private PdfChoice pdfChoice;
    private AlertDialog aiKeyDialog;
    private boolean destroyed;
    private static class Pending {
        int id; String action; byte[] bytes; File packageFile; JavaScriptReplyProxy reply;
        Pending(int id,String action,byte[] bytes,JavaScriptReplyProxy reply){this.id=id;this.action=action;this.bytes=bytes;this.reply=reply;}
    }
    private static class PdfChoice {
        final File file; final Pending pending; AlertDialog dialog;
        PdfChoice(File file, Pending pending){this.file=file;this.pending=pending;}
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        penSetup = new SamsungPenSetup(this, getPreferences(MODE_PRIVATE));
        markerCamReceive = new MarkerCamReceiveSetup(this, this::acceptMarkerCamPng);
        pcTransfer=new TabletPcTransfer(new TabletPcPeers(getApplicationContext()));
        packages = new TabletFnpackFiles(new File(getCacheDir(), "cad-packages"));
        recentFiles = new TabletRecentFiles(local("recent"), getContentResolver());
        aiVault = new TabletAiVault(getApplicationContext());
        chatGptLogin = new TabletChatGptLogin(this, aiVault);
        aiClient = new TabletAiClient(aiVault, chatGptLogin);
        io.execute(packages::pruneAbandoned);
        io.execute(() -> TabletSketchPdf.pruneCache(getCacheDir()));
        web=new WebView(this){
            @Override public boolean dispatchTouchEvent(MotionEvent event){
                return sketchTouch.dispatch(event, getWidth(), getHeight(), this::dispatchWebTouch);
            }
            private boolean dispatchWebTouch(MotionEvent event){
                int action=event.getActionMasked();
                if(action==MotionEvent.ACTION_DOWN||action==MotionEvent.ACTION_POINTER_DOWN){
                    int tool=event.getToolType(event.getActionIndex());
                    if(tool==MotionEvent.TOOL_TYPE_STYLUS||tool==MotionEvent.TOOL_TYPE_ERASER)requestUnbufferedDispatch(event);
                }
                return super.dispatchTouchEvent(event);
            }
        };android.widget.FrameLayout root=new android.widget.FrameLayout(this);root.setBackgroundColor(android.graphics.Color.WHITE);root.addView(web,new android.widget.FrameLayout.LayoutParams(-1,-1));setContentView(root);
        boolean darkAppearance = prefersDarkAppearance();
        applyAppearance(darkAppearance);
        installStartupPanel(root, darkAppearance);
        root.setOnApplyWindowInsetsListener((view,insets)->{view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets.consumeSystemWindowInsets();});
        root.requestApplyInsets();
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);s.setSupportMultipleWindows(false);s.setMediaPlaybackRequiresUserGesture(true);
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
            new AlertDialog.Builder(this).setTitle("Android System WebView aktualisieren").setMessage("Bitte Android System WebView im Play Store aktualisieren und Mini erneut starten.").setPositiveButton("Schließen",(d,w)->finish()).setCancelable(false).show();return;
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        WebViewAssetLoader loader=new WebViewAssetLoader.Builder().addPathHandler("/assets/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request){return asset(loader,request.getUrl());}
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){if(r.isForMainFrame())new AlertDialog.Builder(MainActivity.this).setMessage("Mini konnte nicht geladen werden: "+e.getDescription()).setPositiveButton("Schließen",(d,w)->finish()).show();}
        });
        if(WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE))ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(new ServiceWorkerClientCompat(){@Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest r){return asset(loader,r.getUrl());}});
        WebViewCompat.addWebMessageListener(web,"FormnaroNative",Collections.singleton(ORIGIN),(view,message,origin,main,reply)->{
            if(!main||!ORIGIN.equals(origin.toString()))return;
            try{JSONObject data=new JSONObject(message.getData());int id=data.getInt("id");String action=data.getString("action");JSONObject args=data.optJSONObject("args");
                if (action.equals("startupReady")) {
                    runOnUiThread(this::finishStartup);
                    respond(reply, id, ok());
                    return;
                }
                if (action.equals("markerCamTools")) {
                    runOnUiThread(this::showMarkerCamTools);
                    respond(reply, id, ok());
                    return;
                }
                if (action.equals("drawingDisplayScale")) {
                    var dm = getResources().getDisplayMetrics();
                    var scale = DrawingDisplayScale.resolve(Build.MODEL, Build.DEVICE,
                            dm.xdpi, dm.ydpi, dm.densityDpi,
                            getSharedPreferences("aruco_plate_prefs", MODE_PRIVATE).getAll());
                    respond(reply, id, ok().put("pixelsPerMm", scale.pixelsPerMm())
                            .put("profile", scale.profile()).put("factor", scale.factor()));
                    return;
                }
                if (action.equals("appInfo")) {
                    JSONObject result = ok();
                    runOnUiThread(() -> {
                        try {
                            showAppInfo();
                            respond(reply, id, result);
                        } catch (RuntimeException e) {
                            fail(reply, id, e);
                        }
                    });
                    return;
                }
                if(action.equals("sketchPenSurface")){
                    runOnUiThread(()->{try{sketchTouch.configure(args);respond(reply,id,ok().put("penNearby",sketchTouch.isPenNearby()));}catch(Exception e){fail(reply,id,e);}});
                    return;
                }
                if (action.equals("sPenSetup")) {
                    runOnUiThread(() -> {
                        try {
                            penSetup.show(args != null && args.optBoolean("firstStart"));
                            respond(reply, id, ok());
                        } catch (Exception e) {
                            fail(reply, id, e);
                        }
                    });
                    return;
                }
                if(action.equals("scanPcQr")){runOnUiThread(()->scanPcQr(id,reply));return;}
                if (action.equals("launchCutout")) {
                    runOnUiThread(() -> {
                        try {
                            Intent intent = getPackageManager().getLaunchIntentForPackage(CUTOUT_PACKAGE);
                            if (intent == null) throw new IOException("Formnaro Cutout ist auf diesem Tablet nicht installiert. Gespeicherte Bilder lassen sich über „Foto als Vorlage“ öffnen.");
                            startActivity(intent);
                            respond(reply, id, ok());
                        } catch (Exception e) {
                            fail(reply, id, e);
                        }
                    });
                    return;
                }
                if(action.startsWith("pcTransfer")&&!action.equals("pcTransferCancel")){
                    network.execute(()->{try{respond(reply,id,pcTransfer.execute(action,args));}catch(Exception e){fail(reply,id,e);}});return;
                }
                switch (action) {
                    case "aiKeyPrompt":
                        runOnUiThread(() -> promptAiKey(id, args, reply));
                        return;
                    case "aiStatus":
                    case "aiKeyClear":
                    case "aiRequest":
                    case "aiCancel":
                    case "aiChatGptLogin":
                    case "aiChatGptCancel":
                    case "aiChatGptLogout":
                        ai.execute(() -> {
                            try {
                                respond(reply, id, aiClient.execute(action, args));
                            } catch (Exception e) {
                                fail(reply, id, e);
                            }
                        });
                        return;
                    default:
                        break;
                }
                io.execute(()->{
                try{if(action.startsWith("open")||action.startsWith("save")){document(id,action,args,reply);return;}respond(reply,id,execute(action,args));}
                catch(Exception e){fail(reply,id,e);}
            });}catch(Exception ignored){}
        });
        web.loadUrl(ORIGIN+"/assets/index.html");
        if (state == null) queueSharedSketchPhoto(getIntent());
    }

    private void showAppInfo() {
        String[] links = {
            "Formnaro für Windows",
            "Android-Quellcode auf GitHub",
            "Updates in Google Play",
            "Freiwillig per PayPal spenden",
            "Datenschutz"
        };
        appInfoDialog()
            .setTitle("Formnaro CAD " + BuildConfig.VERSION_NAME)
            .setItems(links, (dialog, index) -> {
                switch (index) {
                    case 0 -> openInfoLink("https://github.com/andyy909/Formnaro-cad/releases/latest");
                    case 1 -> openInfoLink("https://github.com/andyy909/Formnaro-Android");
                    case 2 -> openPlayStore();
                    case 3 -> openInfoLink("https://www.paypal.com/donate/?hosted_button_id=TPZ9RQ242TJES");
                    case 4 -> appInfoDialog()
                        .setTitle(R.string.app_privacy_title)
                        .setMessage(R.string.app_privacy_body)
                        .setPositiveButton("Schließen", null)
                        .show();
                }
            })
            .setNegativeButton("Schließen", null)
            .show();
    }

    private void openPlayStore() {
        String details = "details?id=" + getPackageName();
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://" + details))
                .setPackage("com.android.vending"));
        } catch (ActivityNotFoundException noPlayStore) {
            openInfoLink("https://play.google.com/store/apps/" + details);
        }
    }

    private void openInfoLink(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))
                .addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException noBrowser) {
            appInfoDialog()
                .setMessage("Kein Browser zum Öffnen des Links verfügbar.")
                .setPositiveButton("Schließen", null)
                .show();
        }
    }

    private AlertDialog.Builder appInfoDialog() {
        return new AlertDialog.Builder(this, prefersDarkAppearance()
            ? android.R.style.Theme_Material_Dialog_Alert
            : android.R.style.Theme_Material_Light_Dialog_Alert);
    }

    private boolean prefersDarkAppearance() {
        return getPreferences(MODE_PRIVATE).getBoolean("darkAppearance", true);
    }
    private void installStartupPanel(android.widget.FrameLayout root, boolean dark) {
        startupPanel = new LinearLayout(this);
        startupPanel.setOrientation(LinearLayout.VERTICAL);
        startupPanel.setGravity(Gravity.CENTER);
        startupPanel.setClickable(true);
        startupPanel.setBackgroundColor(dark ? 0xff151f28 : android.graphics.Color.WHITE);
        startupMessage = new TextView(this);
        startupMessage.setTextColor(dark ? android.graphics.Color.WHITE : 0xff151f28);
        startupMessage.setTextSize(18);
        startupMessage.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        startupPanel.addView(startupMessage);
        startupRetry = new Button(this);
        startupRetry.setText("Neu laden");
        startupRetry.setOnClickListener(button -> {
            showStartup();
            web.stopLoading();
            web.loadUrl(ORIGIN+"/assets/index.html");
        });
        startupPanel.addView(startupRetry);
        root.addView(startupPanel, new android.widget.FrameLayout.LayoutParams(-1, -1));
        showStartup();
    }

    private void showStartup() {
        startupMessage.setText("Formnaro wird geladen …");
        startupRetry.setVisibility(View.GONE);
        startupPanel.setVisibility(View.VISIBLE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        startupPanel.removeCallbacks(startupTimeout);
        startupPanel.postDelayed(startupTimeout, 45000);
    }

    private void finishStartup() {
        startupPanel.removeCallbacks(startupTimeout);
        startupPanel.setVisibility(View.GONE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        queueSharedSketchPhoto(intent);
    }

    private void queueSharedSketchPhoto(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        boolean part = "application/vnd.formnaro.markercam-part+json".equals(intent.getType());
        boolean group = "application/vnd.formnaro.markercam-parts+json".equals(intent.getType());
        if (!part && !group && !"image/png".equals(intent.getType())) return;
        io.execute(() -> {
            try {
                Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (!(stream instanceof Uri) || !"content".equals(((Uri) stream).getScheme())) {
                    throw new IOException("Die geteilte PNG-Datei ist nicht lesbar.");
                }
                Uri uri = (Uri) stream;
                if (checkUriPermission(uri, android.os.Process.myPid(), android.os.Process.myUid(),
                        Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
                    throw new IOException("Für das geteilte PNG fehlt die Lesefreigabe.");
                }
                // Only a group from the standalone plate may add editable parts directly.
                if (group && !(MARKER_CAM_PACKAGE + ".fileprovider").equals(uri.getAuthority()))
                    throw new IOException("Unbekannte Quelle für MarkerCam-Teile.");
                byte[] data = read(getContentResolver().openInputStream(uri), group ? SKETCH : part ? 3 * 1024 * 1024 : PROJECT);
                if (group) {
                    publishSharedSketchPhoto(markerCamGroup(data));
                    return;
                }
                if (part) {
                    JSONObject source = new JSONObject(new String(data, StandardCharsets.UTF_8));
                    if (!"MarkerCamPart1".equals(source.getString("format"))) throw new IOException("Format");
                    JSONObject geometry = new JSONObject().put("rings", source.getJSONArray("rings"))
                            .put("warning", source.optBoolean("warning"));
                    if (source.optJSONObject("contourQuality") != null)
                        geometry.put("contourQuality", source.getJSONObject("contourQuality"));
                    if (source.opt("objectHeightMm") instanceof Number)
                        geometry.put("objectHeightMm", source.getDouble("objectHeightMm"));
                    JSONObject result = ok();
                    if (source.has("webp")) {
                        byte[] image = Base64.decode(source.getString("webp"), Base64.NO_WRAP);
                        result = decodeSketchPhoto(ImageDecoder.createSource(ByteBuffer.wrap(image)), false, null);
                        geometry.put("corners", source.getJSONArray("corners"));
                    }
                    publishSharedSketchPhoto(result.put("markerCamPart", geometry));
                    return;
                }
                publishSharedSketchPhoto(decodeSketchPhoto(ImageDecoder.createSource(ByteBuffer.wrap(data)), true,
                        markerCamSize(new ByteArrayInputStream(data))));
            } catch (Exception error) {
                publishSharedSketchPhoto(new JSONObject());
            }
        });
    }

    private JSONObject markerCamGroup(byte[] data) throws Exception {
        JSONObject source = new JSONObject(new String(data, StandardCharsets.UTF_8));
        if (!"MarkerCamParts1".equals(source.getString("format"))) throw new IOException("Format");
        JSONArray parts = source.getJSONArray("parts");
        if (parts.length() < 1 || parts.length() > 64) throw new IOException("Teilezahl");
        int points = 0;
        long pixels = 0;
        boolean photos = parts.getJSONObject(0).has("webp");
        for (int i = 0; i < parts.length(); ++i) {
            JSONObject part = parts.getJSONObject(i);
            if (!"MarkerCamPart1".equals(part.getString("format")) || photos != part.has("webp")
                    || photos != part.has("corners")) throw new IOException("Unvollständige Gruppe");
            JSONArray rings = part.getJSONArray("rings");
            if (rings.length() < 1 || rings.length() > 64) throw new IOException("Konturenzahl");
            for (int r = 0; r < rings.length(); ++r) points += rings.getJSONArray(r).length();
            if (points > 16000) throw new IOException("Zu viele Konturpunkte");
            if (photos) {
                String encoded = part.getString("webp");
                if (encoded.length() > 1400000) throw new IOException("Fotogröße");
                byte[] image = Base64.decode(encoded, Base64.NO_WRAP);
                BitmapFactory.Options size = new BitmapFactory.Options();
                size.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(image, 0, image.length, size);
                pixels += (long)size.outWidth * size.outHeight;
                if (!"image/webp".equals(size.outMimeType) || size.outWidth < 1 || size.outWidth > 1280
                        || size.outHeight < 1 || size.outHeight > 1280 || pixels > 16777216L)
                    throw new IOException("Ungültige Teiloberfläche");
            }
        }
        // Keep the original alpha channel and avoid a second lossy conversion on the bridge.
        return ok().put("markerCamGroup", parts);
    }

    private void showMarkerCamTools() {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this)
                .setTitle("MarkerCam")
                .setItems(new String[]{"MarkerCam-App öffnen", "Foto über WLAN empfangen"}, (dialog, choice) -> {
                    if (choice == 0) launchMarkerCam();
                    else markerCamReceive.show();
                })
                .setNegativeButton("Schließen", null)
                .show();
    }

    private void launchMarkerCam() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(MARKER_CAM_PACKAGE);
        if (launch != null) {
            // The standalone plate needs the same WLAN port before our onStop runs.
            markerCamReceive.stop();
            try {
                startActivity(launch);
                return;
            } catch (ActivityNotFoundException | SecurityException unavailable) {
                markerCamReceive.start();
            }
        }
        new AlertDialog.Builder(this)
                .setTitle("MarkerCam nicht verfügbar")
                .setMessage("Installiere die separate MarkerCam-App für Kamera und Messplatte. "
                        + "Fotos kannst du auch über WLAN empfangen oder als Vorlage öffnen.")
                .setPositiveButton("Schließen", null)
                .show();
    }

    boolean acceptMarkerCamPng(byte[] data) {
        if (data == null || data.length > PROJECT) return false;
        try {
            MarkerCamPng.Size metric = markerCamSize(new ByteArrayInputStream(data));
            JSONObject photo = decodeSketchPhoto(ImageDecoder.createSource(ByteBuffer.wrap(data)), true, metric)
                    .put("markerCamRemote", true);
            markerCamHandler.post(() -> displayMarkerCamPhoto(photo));
            return true;
        } catch (Exception error) {
            return false;
        }
    }

    private void displayMarkerCamPhoto(JSONObject photo) {
        if (isDestroyed()) return;
        if (markerCamReceive.dismissDialog()) {
            try {
                photo.put("markerCamAutoOpen", true);
            } catch (JSONException error) {
                throw new IllegalStateException(error);
            }
        }
        io.execute(() -> publishSharedSketchPhoto(photo));
    }

    private void publishSharedSketchPhoto(JSONObject photo) {
        sharedSketchPhoto = photo;
        runOnUiThread(() -> {
            if (!isDestroyed() && web != null) {
                web.evaluateJavascript("window.dispatchEvent(new Event('mini-shared-sketch-photo'))", null);
            }
        });
    }
    private void applyAppearance(boolean dark) {
        int color = dark ? 0xff151f28 : android.graphics.Color.WHITE;
        android.view.View decor = getWindow().getDecorView();
        int lightFlags = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                | android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        int flags = decor.getSystemUiVisibility();
        decor.setSystemUiVisibility(dark ? flags & ~lightFlags : flags | lightFlags);
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(color);
        web.setBackgroundColor(color);
        if (web.getParent() instanceof android.view.View) ((android.view.View) web.getParent()).setBackgroundColor(color);
    }
    private WebResourceResponse asset(WebViewAssetLoader loader,Uri uri){
        WebResourceResponse response=loader.shouldInterceptRequest(uri);
        if(response==null)return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
        String path=uri.getPath();if(path!=null){if(path.endsWith(".wasm"))response.setMimeType("application/wasm");if(path.endsWith(".js"))response.setMimeType("text/javascript");}
        // The bundled OCCT worker uses Emscripten-generated Embind wrappers. Keep
        // their JS evaluation allowance isolated from the editor and other workers.
        boolean cadWorker=path!=null&&path.matches("/assets/assets/tablet-sketch-worker-[A-Za-z0-9_-]+[.]js");
        String scripts=cadWorker?"'self' 'wasm-unsafe-eval' 'unsafe-eval'":"'self' 'wasm-unsafe-eval'";
        response.setResponseHeaders(Collections.singletonMap("Content-Security-Policy","default-src 'self'; script-src "+scripts+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'"));return response;
    }
    private JSONObject ok() throws JSONException{return new JSONObject().put("ok",true);}
    private void respond(JavaScriptReplyProxy reply,int id,JSONObject result){runOnUiThread(()->{try{reply.postMessage(new JSONObject().put("id",id).put("result",result).toString());}catch(Exception ignored){}});}
    private void fail(JavaScriptReplyProxy reply,int id,Exception e){try{respond(reply,id,new JSONObject().put("ok",false).put("error",e.getMessage()==null?"Dateizugriff fehlgeschlagen":e.getMessage()));}catch(Exception ignored){}}
    private File local(String name){return new File(getFilesDir(),name);}
    private byte[] read(InputStream input,int max)throws Exception{if(input==null)throw new IOException("Datei nicht lesbar.");try(InputStream in=input;ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] block=new byte[65536];int n;while((n=in.read(block))!=-1){if(out.size()+n>max)throw new IOException("Datei überschreitet das Größenlimit.");out.write(block,0,n);}return out.toByteArray();}}
    private byte[] read(File file,int max)throws Exception{return read(new AtomicFile(file).openRead(),max);}
    private String text(File file,int max)throws Exception{return new String(read(file,max),StandardCharsets.UTF_8);}
    private void atomic(File file,byte[] data)throws Exception{File parent=file.getParentFile();if(!parent.exists()&&!parent.mkdirs())throw new IOException("Speicherordner nicht verfügbar.");AtomicFile atomic=new AtomicFile(file);FileOutputStream out=null;try{out=atomic.startWrite();out.write(data);atomic.finishWrite(out);}catch(Exception e){if(out!=null)atomic.failWrite(out);throw e;}}
    private byte[] project(JSONObject args)throws Exception{String text=args.getString("text");byte[] bytes=text.getBytes(StandardCharsets.UTF_8);if(bytes.length>PROJECT)throw new IOException("Projekt ist größer als 32 MB.");JSONObject p=new JSONObject(text);if(!"Formnaro-Mini".equals(p.optString("format"))||p.optInt("version")!=1||p.getJSONArray("nodes").length()>200)throw new IOException("Ungültiges Mini-Projekt.");return bytes;}
    private JSONObject metadata(JSONObject a,long saved)throws Exception{String name=a.getString("name").trim(),folder=a.optString("folder","").trim();if(name.isEmpty()||name.length()>100||folder.length()>100)throw new IOException("Ungültiger Bibliotheksname oder Ordner.");return new JSONObject().put("name",name).put("folder",folder).put("favorite",a.getBoolean("favorite")).put("saved",saved);}
    private File entry(String id)throws Exception{if(!id.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"))throw new IOException("Ungültiger Bibliothekseintrag.");return local("Bibliothek/"+id);}
    private JSONObject execute(String action,JSONObject a)throws Exception{
        switch(action){
            case "takeSharedSketchPhoto": {
                JSONObject result = sharedSketchPhoto;
                sharedSketchPhoto = null;
                if (result == null) return ok().put("empty", true);
                if (!result.optBoolean("ok")) {
                    return result.put("ok", false).put("error", "Geteilte Datei konnte nicht geöffnet werden.");
                }
                return result;
            }
            case "appearance": {
                boolean dark = a.getBoolean("dark");
                if (!getPreferences(MODE_PRIVATE).edit().putBoolean("darkAppearance",dark).commit())
                    throw new IOException("Farbschema konnte nicht gespeichert werden.");
                runOnUiThread(() -> applyAppearance(dark));
                return ok();
            }
            case "close":{String error=a.optString("error","");runOnUiThread(()->{if(!error.isEmpty()&&!error.equals("null"))new AlertDialog.Builder(this).setMessage("Sicherung fehlgeschlagen: "+error+". Bitte das Projekt speichern.").setPositiveButton("Zurück",null).show();else finish();});return ok();}
            case "restore":{
                JSONObject result=ok().put("verification",false);File saved=local("autosave.fmini");
                result.put("darkAppearance",prefersDarkAppearance());
                result.put("sPenSetupAvailable", penSetup.isAvailable());
                result.put("pcAgentChatEnabled", BuildConfig.PC_AGENT_CHAT_ENABLED);
                if(saved.exists()||local("autosave.fmini.bak").exists())try{result.put("text",text(saved,PROJECT));}catch(Exception e){result.put("error",e.getMessage());}
                try{result.put("settings",new JSONObject(text(local("einstellungen.json"),8192)));}catch(Exception ignored){}return result;
            }
            case "autosave":atomic(local("autosave.fmini"),project(a));return ok();
            case "cadRecovery":{
                File saved=local(CAD_RECOVERY);
                JSONObject result=ok();
                if(saved.exists()||local(CAD_RECOVERY+".bak").exists())
                    result.put("checkpoint",readCadCheckpoint(saved));
                return result;
            }
            case "cadCheckpoint":writeCadCheckpoint(a);return ok();
            case "cadCheckpointFnpack":writeCadCheckpointFnpack(a);return ok();
            case "pcFavoritesRead":
                return ok().put("favorites",new JSONArray(
                    getPreferences(MODE_PRIVATE).getString("pcFavorites","[\"top\",\"spotlight\"]")));
            case "pcFavoritesWrite": {
                JSONArray picks=a.getJSONArray("favorites");
                List<String> actions=Arrays.asList("top","front","right","iso","isolate","spotlight");
                if(picks.length()!=2||!actions.contains(picks.optString(0))||
                    !actions.contains(picks.optString(1))||picks.getString(0).equals(picks.getString(1)))
                    throw new IOException("Ungültige PC-Favoriten.");
                if(!getPreferences(MODE_PRIVATE).edit().putString("pcFavorites",picks.toString()).commit())
                    throw new IOException("PC-Favoriten konnten nicht gespeichert werden.");
                return ok();
            }
            case "sketchbookRead": {
                File saved=local("tablet-sketchbook.json");
                JSONObject result=ok();
                if(saved.exists()||local("tablet-sketchbook.json.bak").exists())
                    result.put("text",text(saved,2*1024*1024));
                return result;
            }
            case "sketchbookWrite": {
                String source=a.getString("text");
                byte[] bytes=source.getBytes(StandardCharsets.UTF_8);
                if(bytes.length>2*1024*1024)throw new IOException("Skizzenblock ist voll. Seite vereinfachen.");
                JSONObject book=new JSONObject(source);
                int pages=book.getJSONArray("pages").length();
                if(book.optInt("version")!=1||pages<1||pages>32)throw new IOException("Ungültiger Skizzenblock.");
                File saved=local("tablet-sketchbook.json");
                atomic(saved,bytes);
                if(!Arrays.equals(read(saved,2*1024*1024),bytes))throw new IOException("Skizzenblock konnte nicht gesichert werden.");
                return ok();
            }
            case "fnpackBegin": return ok().put("sourceId", packages.create());
            case "fnpackRead": {
                byte[] chunk = packages.range(a.getString("sourceId"), a.getLong("offset"), a.getInt("size"));
                return ok().put("base64", Base64.encodeToString(chunk, Base64.NO_WRAP));
            }
            case "fnpackAppend": {
                String encoded = a.getString("base64");
                if (encoded.length() > 4 * ((TabletFnpackFiles.CHUNK_BYTES + 2) / 3))
                    throw new IOException("Geometriepaket-Block zu groß.");
                packages.append(a.getString("sourceId"), a.getLong("offset"), Base64.decode(encoded,Base64.DEFAULT));
                return ok();
            }
            case "fnpackRelease": packages.release(a.getString("sourceId")); return ok();
            case "pcTransferCancel": return pcTransfer.cancelAssistant(a.getString("id"));
            case "settings":{
                int quality=a.getInt("quality");double snap=a.getDouble("snap");if(!Arrays.asList(32,64,128).contains(quality)||!Arrays.asList(0d,.1d,1d,5d).contains(snap))throw new IOException("Ungültige Einstellungen.");
                atomic(local("einstellungen.json"),new JSONObject().put("quality",quality).put("snap",snap).put("surfaceAlign",a.getBoolean("surfaceAlign")).toString().getBytes(StandardCharsets.UTF_8));return ok();
            }
            case "libraryList":{
                JSONArray entries=new JSONArray();int skipped=0;File[] dirs=local("Bibliothek").listFiles();if(dirs!=null)for(File dir:dirs){if(!dir.isDirectory()||dir.getName().startsWith("."))continue;try{File valid=entry(dir.getName());JSONObject meta=new JSONObject(text(new File(valid,"meta.json"),8192));entries.put(metadata(meta,meta.getLong("saved")).put("id",dir.getName()));}catch(Exception e){skipped++;}}return ok().put("entries",entries).put("skipped",skipped);
            }
            case "librarySave":{
                byte[] model=project(a);JSONObject meta=metadata(a,System.currentTimeMillis());String image=a.getString("image");if(image.length()>360000||!image.startsWith("data:image/png;base64,"))throw new IOException("Ungültiges Vorschaubild.");byte[] png=Base64.decode(image.substring(22),Base64.DEFAULT);
                BitmapFactory.Options size=new BitmapFactory.Options();size.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(png,0,png.length,size);if(png.length>256*1024||size.outWidth<1||size.outHeight<1||size.outWidth>512||size.outHeight>512||!"image/png".equals(size.outMimeType))throw new IOException("Ungültiges PNG-Bild.");
                String id=UUID.randomUUID().toString();File target=entry(id),temp=local("Bibliothek/."+id);atomic(new File(temp,"model.fmini"),model);atomic(new File(temp,"preview.png"),png);atomic(new File(temp,"meta.json"),meta.toString().getBytes(StandardCharsets.UTF_8));if(!temp.renameTo(target))throw new IOException("Bibliothek konnte nicht gesichert werden.");return ok().put("id",id);
            }
            case "libraryLoad":return ok().put("text",text(new File(entry(a.getString("id")),"model.fmini"),PROJECT));
            case "libraryThumbnail":return ok().put("image","data:image/png;base64,"+Base64.encodeToString(read(new File(entry(a.getString("id")),"preview.png"),256*1024),Base64.NO_WRAP));
            case "libraryUpdate":{
                File file=new File(entry(a.getString("id")),"meta.json");JSONObject previous=new JSONObject(text(file,8192));atomic(file,metadata(a,previous.getLong("saved")).toString().getBytes(StandardCharsets.UTF_8));return ok();
            }
            case "recentList":
                return recentFiles.list().put("ok", true);
            case "recentOpen":
                return openRecentProject(a == null ? "" : a.optString("id", ""));
            case "exampleOpen":
                return openExample(a == null ? "" : a.optString("id", ""));
            case "recentImage":
                recentFiles.image(a == null ? "" : a.optString("id", ""), a == null ? "" : a.optString("image", ""));
                return ok();
            case "recentRemove":
                recentFiles.remove(a == null ? "" : a.optString("id", ""));
                return ok();
            default:throw new IOException("Unbekannter Mini-Befehl.");
        }
    }
    private String documentName(Uri uri, String fallback) {
        try (Cursor cursor = getContentResolver().query(
                uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            String name = cursor != null && cursor.moveToFirst() ? cursor.getString(0) : null;
            return name == null || name.trim().isEmpty() ? fallback : name;
        }
    }
    private String decodeCadProject(byte[] bytes) throws IOException {
        try {
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException error) {
            throw new IOException("Projektdatei muss gültiges UTF-8 enthalten.", error);
        }
    }
    private void checkCadCheckpointHeader(JSONObject value) throws Exception {
        String name=value.getString("name");
        if(name.trim().isEmpty()||name.length()>1024||!(value.opt("saved") instanceof Boolean))
            throw new IOException("Ungültiger CAD-Wiederherstellungsstand.");
    }
    private void writeCadCheckpoint(JSONObject value) throws Exception {
        checkCadCheckpointHeader(value);
        byte[] body=value.getString("text").getBytes(StandardCharsets.UTF_8);
        if(body.length==0||body.length>CAD_RECOVERY_BYTES)throw new IOException("Ungültige Größe des CAD-Wiederherstellungsstands.");
        byte[] header=(new JSONObject().put("version",1).put("name",value.getString("name"))
                .put("saved",value.getBoolean("saved")).toString()+"\n").getBytes(StandardCharsets.UTF_8);
        AtomicFile state=new AtomicFile(local(CAD_RECOVERY));
        FileOutputStream stream=state.startWrite();
        try {
            stream.write(header);
            stream.write(body);
            stream.getFD().sync();
            state.finishWrite(stream);
        } catch(Exception error) {
            state.failWrite(stream);
            throw error;
        }
        // AtomicFile logs rename failures without throwing. Only acknowledge
        // the checkpoint after reading back the committed bytes.
        try(InputStream committed=state.openRead()){
            if(!matches(committed,header)||!matches(committed,body)||committed.read()!=-1)
                throw new IOException("CAD-Wiederherstellungsstand konnte nicht gesichert werden.");
        }
    }
    private boolean matches(InputStream input,byte[] bytes) throws IOException {
        byte[] block=new byte[Math.min(65536,bytes.length)];
        for(int offset=0;offset<bytes.length;){
            int count=input.read(block,0,Math.min(block.length,bytes.length-offset));
            if(count<=0)return false;
            for(int i=0;i<count;i++)if(block[i]!=bytes[offset+i])return false;
            offset+=count;
        }
        return true;
    }
    private void writeCadCheckpointFnpack(JSONObject value) throws Exception {
        checkCadCheckpointHeader(value);
        File source = packages.file(value.getString("sourceId"));
        if (source.length() < 64) throw new IOException("Ungültiger Geometriepaket-Wiederherstellungsstand.");
        byte[] header = (new JSONObject().put("version", 2).put("name", value.getString("name"))
                .put("saved", value.getBoolean("saved")).toString() + "\n").getBytes(StandardCharsets.UTF_8);
        AtomicFile state = new AtomicFile(local(CAD_RECOVERY));
        FileOutputStream stream = state.startWrite();
        try (InputStream input = new FileInputStream(source)) {
            stream.write(header);
            byte[] buffer = new byte[TabletFnpackFiles.CHUNK_BYTES];
            for (int length; (length = input.read(buffer)) != -1;) stream.write(buffer, 0, length);
            stream.getFD().sync();
            state.finishWrite(stream);
        } catch (Exception error) {
            state.failWrite(stream);
            throw error;
        }
        try (FileInputStream committed = state.openRead()) {
            if (committed.getChannel().size() != header.length + source.length() || !matches(committed, header))
                throw new IOException("CAD-Wiederherstellungsstand konnte nicht gesichert werden.");
        }
    }
    private JSONObject readCadCheckpoint(File saved) throws Exception {
        AtomicFile state = new AtomicFile(saved);
        try (InputStream input = new BufferedInputStream(state.openRead())) {
            ByteArrayOutputStream header = new ByteArrayOutputStream();
            for (int ch; (ch = input.read()) != '\n';) {
                if (ch < 0 || header.size() >= 8192) throw new IOException("CAD-Wiederherstellungsstand ist beschädigt.");
                header.write(ch);
            }
            JSONObject value = new JSONObject(decodeCadProject(header.toByteArray()));
            checkCadCheckpointHeader(value);
            switch (value.optInt("version")) {
                case 1: return value.put("text", decodeCadProject(read(input, CAD_RECOVERY_BYTES)));
                case 2: {
                    String sourceId = packages.ingest(input);
                    return value.put("format", "fnpack").put("sourceId", sourceId)
                            .put("size", packages.file(sourceId).length());
                }
                default: throw new IOException("Unbekannter CAD-Wiederherstellungsstand.");
            }
        }
    }
    private boolean isStepName(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".step") || lower.endsWith(".stp");
    }
    private JSONObject readStep(Uri uri, String name) throws Exception {
        if (!isStepName(name)) throw new IOException("Eine Datei mit Endung .step oder .stp wählen.");
        String sourceId = packages.ingest(getContentResolver().openInputStream(uri), STEP_IMPORT_BYTES,
                "STEP-Datei ist größer als 40 MiB.");
        long size = packages.file(sourceId).length();
        if (size == 0) {
            packages.release(sourceId);
            throw new IOException("Die STEP-Datei ist leer.");
        }
        return ok().put("name", name).put("format", "step").put("sourceId", sourceId).put("size", size);
    }
    private JSONObject readImport(Uri uri) throws Exception {
        String name = documentName(uri, "Import.stl");
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".fnpack")) return readFnpack(uri,name);
        if (lower.endsWith(".ocad")) {
            byte[] bytes = read(getContentResolver().openInputStream(uri), SKETCH);
            return ok().put("name", name).put("format", "ocad").put("text", decodeCadProject(bytes));
        }
        if (isStepName(name)) return readStep(uri, name);
        if (lower.endsWith(".fmini")) {
            throw new IOException("Mini-Projekte (.fmini) kannst du oben über „Öffnen“ laden.");
        }
        byte[] bytes = read(getContentResolver().openInputStream(uri), STL);
        return ok().put("name", name).put("format", "stl")
                .put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
    }
    private JSONObject openExample(String id) throws Exception {
        switch (id) {
            case "card": {
                byte[] bytes = read(getAssets().open("examples/MarkerCam-Karte.fmini"), PROJECT);
                return ok().put("kind", "mini").put("name", "MarkerCam-Karte.fmini")
                        .put("text", new String(bytes, StandardCharsets.UTF_8));
            }
            case "vise":
                return ingestFnpack(getAssets().open("examples/Praezisionsschraubstock.fnpack"),
                        "Präzisionsschraubstock.fnpack").put("kind", "cad");
            default:
                throw new IOException("Unbekanntes Beispiel.");
        }
    }
    private JSONObject readFnpack(Uri uri, String name) throws Exception {
        return ingestFnpack(getContentResolver().openInputStream(uri), name);
    }
    private JSONObject ingestFnpack(InputStream input, String name) throws Exception {
        if (input == null) throw new FileNotFoundException("Die Datei ist nicht mehr lesbar.");
        String sourceId = packages.ingest(input);
        return ok().put("name",name).put("format","fnpack").put("sourceId",sourceId)
                .put("size",packages.file(sourceId).length());
    }
    private JSONObject readMiniProject(Uri uri) throws Exception {
        InputStream input = getContentResolver().openInputStream(uri);
        if (input == null) throw new FileNotFoundException("Die Datei ist nicht mehr lesbar.");
        byte[] bytes = read(input, PROJECT);
        return ok().put("text", new String(bytes, StandardCharsets.UTF_8));
    }
    private JSONObject readCadProject(Uri uri, String fallbackName) throws Exception {
        String fallback = fallbackName == null || fallbackName.trim().isEmpty()
                ? "Formnaro-Projekt.ocad" : fallbackName;
        String name = documentName(uri, fallback);
        if (name.toLowerCase(Locale.ROOT).endsWith(".fnpack")) return readFnpack(uri, name);
        InputStream input = getContentResolver().openInputStream(uri);
        if (input == null) throw new FileNotFoundException("Die Datei ist nicht mehr lesbar.");
        byte[] bytes = read(input, SKETCH);
        return ok().put("name", name).put("text", decodeCadProject(bytes));
    }
    private JSONObject openRecentProject(String id) throws Exception {
        TabletRecentFiles.Entry entry;
        try {
            entry = recentFiles.entry(id);
        } catch (FileNotFoundException missing) {
            return missingRecent(missing.getMessage());
        } catch (SecurityException missing) {
            return missingRecent("Die Datei ist nicht mehr lesbar.");
        }
        JSONObject result;
        String rememberedName;
        try {
            if ("mini".equals(entry.kind)) {
                result = readMiniProject(entry.uri);
                rememberedName = recentName(entry.uri,
                        entry.name == null || entry.name.trim().isEmpty() ? "Mini-Projekt.fmini" : entry.name);
            } else if ("cad".equals(entry.kind)) {
                result = readCadProject(entry.uri, entry.name);
                rememberedName = result.optString("name", entry.name);
            } else {
                return missingRecent("Unbekannte Dateiart.");
            }
        } catch (FileNotFoundException | SecurityException missing) {
            return missingRecent("Die Datei ist nicht mehr lesbar.");
        }
        result.put("kind", entry.kind);
        String recentId = rememberRecentId(entry.uri, rememberedName, entry.kind);
        result.put("recentId", recentId != null ? recentId : id);
        return result;
    }
    private JSONObject missingRecent(String message) throws JSONException {
        return new JSONObject()
                .put("ok", false)
                .put("missing", true)
                .put("error", message == null || message.trim().isEmpty()
                        ? "Die Datei ist nicht mehr lesbar." : message);
    }
    private String recentName(Uri uri, String fallback) {
        try {
            return documentName(uri, fallback);
        } catch (Exception ignored) {
            return fallback;
        }
    }
    private void rememberRecent(JSONObject result, Uri uri, String name, String kind) {
        String recentId = rememberRecentId(uri, name, kind);
        if (recentId != null) {
            try {
                result.put("recentId", recentId);
            } catch (JSONException ignored) {
            }
        }
    }
    private String rememberRecentId(Uri uri, String name, String kind) {
        try {
            String label = name == null ? "" : name.trim();
            if (label.isEmpty()) label = "cad".equals(kind) ? "Formnaro-Projekt" : "Mini-Projekt";
            if (label.length() > 120) label = label.substring(0, 120).trim();
            return recentFiles.remember(uri, label, kind);
        } catch (Exception ignored) {
            return null;
        }
    }
    private void promptAiKey(int id, JSONObject args, JavaScriptReplyProxy reply) {
        String provider = args == null ? "" : args.optString("provider", "");
        if (!TabletAiClient.DEEPSEEK.equals(provider) && !TabletAiClient.OPENAI.equals(provider)) {
            fail(reply, id, new IllegalArgumentException("Unbekannter KI-Anbieter."));
            return;
        }
        if (destroyed || isFinishing() || isDestroyed()) {
            fail(reply, id, new IOException("Schlüsseldialog nicht verfügbar."));
            return;
        }
        if (aiKeyDialog != null) {
            fail(reply, id, new IOException("Ein Schlüsseldialog ist bereits geöffnet."));
            return;
        }
        boolean dark = getPreferences(MODE_PRIVATE).getBoolean("darkAppearance", false);
        int dialogTheme = dark
                ? android.R.style.Theme_Material_Dialog_Alert
                : android.R.style.Theme_Material_Light_Dialog_Alert;
        Context dialogContext = new ContextThemeWrapper(this, dialogTheme);
        String label = TabletAiClient.DEEPSEEK.equals(provider) ? "DeepSeek" : "OpenAI";

        float density = getResources().getDisplayMetrics().density;
        int padH = Math.round(24 * density);
        int padV = Math.round(8 * density);

        EditText input = new EditText(dialogContext);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_VARIATION_PASSWORD
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        input.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING | EditorInfo.IME_ACTION_DONE);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(2048)});
        input.setHint("API-Schlüssel");
        input.setMinHeight(Math.round(48 * density));

        LinearLayout container = new LinearLayout(dialogContext);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(padH, padV, padH, padV);
        container.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        container.addView(input, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        boolean[] answered = {false};
        AlertDialog dialog = new AlertDialog.Builder(this, dialogTheme)
                .setTitle(label + "-API-Schlüssel")
                .setMessage("Gib deinen API-Schlüssel für " + label + " ein. Er bleibt verschlüsselt auf diesem Gerät.")
                .setView(container)
                .setPositiveButton("Speichern", null)
                .setNegativeButton("Abbrechen", null)
                .create();
        Window window = dialog.getWindow();
        if (window != null) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        }
        dialog.setOnDismissListener(ignored -> {
            if (aiKeyDialog == dialog) aiKeyDialog = null;
            input.setText("");
            if (answered[0]) return;
            answered[0] = true;
            if (destroyed || isDestroyed()) return;
            try {
                ai.execute(() -> {
                    try {
                        respond(reply, id, ok().put("hasKey", aiVault.has(provider)));
                    } catch (Exception e) {
                        fail(reply, id, e);
                    }
                });
            } catch (RejectedExecutionException ignoredShutdown) {
            }
        });
        aiKeyDialog = dialog;
        try {
            dialog.show();
        } catch (RuntimeException error) {
            if (aiKeyDialog == dialog) aiKeyDialog = null;
            answered[0] = true;
            input.setText("");
            fail(reply, id, new IOException("Schlüsseldialog konnte nicht geöffnet werden.", error));
            return;
        }
        Button saveButton = dialog.getButton(DialogInterface.BUTTON_POSITIVE);
        Runnable submit = () -> {
            if (answered[0]) return;
            String value = input.getText().toString().trim();
            if (!TabletAiVault.validKey(value)) {
                input.setError("Der Schlüssel muss 8 bis 512 druckbare Zeichen haben.");
                return;
            }
            answered[0] = true;
            input.setText("");
            dialog.dismiss();
            try {
                ai.execute(() -> {
                    try {
                        aiVault.put(provider, value);
                        respond(reply, id, ok().put("hasKey", aiVault.has(provider)));
                    } catch (Exception e) {
                        fail(reply, id, e);
                    }
                });
            } catch (RejectedExecutionException error) {
                fail(reply, id, new IOException("Schlüssel konnte nicht gespeichert werden.", error));
            }
        };
        if (saveButton != null) saveButton.setOnClickListener(view -> submit.run());
        input.setOnEditorActionListener((view, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                submit.run();
                return true;
            }
            return false;
        });
        input.requestFocus();
    }
    private void closeAiKeyDialog() {
        AlertDialog dialog = aiKeyDialog;
        aiKeyDialog = null;
        if (dialog != null) dialog.dismiss();
    }
    private JSONObject readSketchPhoto(Uri uri) throws Exception {
        return decodeSketchPhoto(ImageDecoder.createSource(getContentResolver(), uri), false,
                markerCamSize(getContentResolver().openInputStream(uri)));
    }

    private MarkerCamPng.Size markerCamSize(InputStream source) {
        if (source == null) return null;
        try (InputStream input = new BufferedInputStream(source)) {
            return MarkerCamPng.read(input);
        } catch (IOException ignored) {
            return null;
        }
    }

    private void openSketchPhoto(Pending pending, Uri uri) throws Exception {
        String name = documentName(uri, "Vorlage");
        String mime = getContentResolver().getType(uri);
        if (TabletSketchPdf.isPdf(mime, name)) {
            openPdfSketchPhoto(pending, uri);
            return;
        }
        finishSketchPhoto(pending, readSketchPhoto(uri));
    }

    private void openPdfSketchPhoto(Pending pending, Uri uri) throws Exception {
        File file = TabletSketchPdf.copyToCache(getContentResolver(), uri, getCacheDir());
        try {
            int pages = TabletSketchPdf.pageCount(file);
            if (pages == 1) {
                finishSketchPhoto(pending, TabletSketchPdf.render(file, 0));
                return;
            }
            File choiceFile = file;
            file = null;
            runOnUiThread(() -> choosePdfPage(pending, choiceFile, pages));
        } finally {
            if (file != null) file.delete();
        }
    }

    private void choosePdfPage(Pending pending, File file, int pages) {
        if (sketchPhotoRead != pending || isDestroyed() || isFinishing()) {
            file.delete();
            return;
        }
        String[] labels = new String[pages];
        for (int index = 0; index < pages; index++) labels[index] = "Seite " + (index + 1);
        PdfChoice choice = new PdfChoice(file, pending);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("PDF-Seite wählen")
                .setItems(labels, (ignored, index) -> {
                    if (pdfChoice != choice) return;
                    pdfChoice = null;
                    io.execute(() -> {
                        try { finishSketchPhoto(pending, TabletSketchPdf.render(file, index)); }
                        catch (Exception error) { failSketchPhoto(pending, error); }
                        finally { file.delete(); }
                    });
                })
                .setNegativeButton("Abbrechen", (ignored, which) -> cancelPdfChoice(choice))
                .setOnCancelListener(ignored -> cancelPdfChoice(choice))
                .create();
        choice.dialog = dialog;
        pdfChoice = choice;
        try {
            dialog.show();
        } catch (RuntimeException error) {
            pdfChoice = null;
            file.delete();
            failSketchPhoto(pending, new IOException("PDF-Seite konnte nicht ausgewählt werden.", error));
        }
    }

    private void cancelPdfChoice(PdfChoice choice) {
        if (pdfChoice != choice) return;
        pdfChoice = null;
        if (choice.dialog != null) choice.dialog.dismiss();
        choice.file.delete();
        try { finishSketchPhoto(choice.pending, new JSONObject().put("ok", false)); } catch (org.json.JSONException ignored) {}
    }

    private void closePdfChoice() {
        sketchPhotoRead = null;
        PdfChoice choice = pdfChoice;
        pdfChoice = null;
        if (choice == null) return;
        if (choice.dialog != null) choice.dialog.dismiss();
        choice.file.delete();
    }

    private void finishSketchPhoto(Pending pending, JSONObject result) throws org.json.JSONException {
        // Raster payloads are serialized by the file executor before the UI sends them.
        String message = new JSONObject().put("id", pending.id).put("result", result).toString();
        runOnUiThread(() -> {
            if (sketchPhotoRead != pending) return;
            sketchPhotoRead = null;
            try { pending.reply.postMessage(message); } catch (Exception ignored) {}
        });
    }

    private void failSketchPhoto(Pending pending, Exception error) {
        try {
            String message = error.getMessage() == null ? "Vorlage konnte nicht geöffnet werden." : error.getMessage();
            finishSketchPhoto(pending, new JSONObject().put("ok", false).put("error", message));
        } catch (org.json.JSONException ignored) {}
    }

    private JSONObject decodeSketchPhoto(ImageDecoder.Source source, boolean pngOnly, MarkerCamPng.Size metric) throws Exception {
        // Decode the document's orientation and keep only a bounded image for tracing.
        Bitmap photo = ImageDecoder.decodeBitmap(source, (decoder, info, input) -> {
            if (pngOnly && !"image/png".equals(info.getMimeType())) throw new IllegalArgumentException("PNG-Datei erwartet.");
            android.util.Size size = info.getSize();
            double scale = Math.min(1, 1600.0 / Math.max(size.getWidth(), size.getHeight()));
            decoder.setTargetSize(Math.max(1, (int)Math.round(size.getWidth() * scale)),
                    Math.max(1, (int)Math.round(size.getHeight() * scale)));
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
        });
        try (ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            boolean png = pngOnly || metric != null || photo.hasAlpha();
            Bitmap.CompressFormat format = png ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG;
            if (!photo.compress(format, 90, output)) throw new IOException("Foto konnte nicht gelesen werden.");
            JSONObject result = ok().put("mime", png ? "image/png" : "image/jpeg")
                    .put("width", photo.getWidth()).put("height", photo.getHeight())
                    .put("base64", Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP));
            if (metric != null) {
                result.put("metricWidthMm", metric.widthMm()).put("metricHeightMm", metric.heightMm());
            }
            return result;
        } finally {
            photo.recycle();
        }
    }
    private void document(int id,String action,JSONObject args,JavaScriptReplyProxy reply)throws Exception{
        boolean saveSketch=action.equals("saveTabletSketch");
        boolean saveCad = action.equals("saveCadProject");
        boolean saveStep = action.equals("saveCadStep");
        boolean saveDrawing = action.equals("saveCadDrawing");
        boolean savePack = action.equals("saveCadFnpack");
        boolean saveBinary = action.equals("saveBinaryExport");
        String binaryFormat = saveBinary ? args.getString("format") : "";
        boolean openPhoto = action.equals("openSketchPhoto");
        boolean save=saveSketch||saveCad||saveStep||saveDrawing||savePack||saveBinary||action.equals("saveProject")||action.equals("saveExport");
        if(!save&&!openPhoto&&!action.equals("openCadProject")&&!action.equals("openTabletSketch")&&!action.equals("openProject")&&!action.equals("openImport")&&!action.equals("openCadStep"))throw new IOException("Unbekannter Dateibefehl.");
        byte[] bytes=null;if(action.equals("saveProject"))bytes=project(args);
        if (saveSketch || saveCad) {
            bytes=args.getString("text").getBytes(StandardCharsets.UTF_8);
            if (bytes.length > SKETCH) throw new IOException(saveCad
                    ? "CAD-Projekt ist größer als 8 MiB." : "Skizzenprojekt ist größer als 8 MB.");
        }
        if(action.equals("saveExport")){
            String encoded=args.getString("base64");if(encoded.length()>140*1024*1024)throw new IOException("STL-Ausgabe zu groß.");bytes=Base64.decode(encoded,Base64.DEFAULT);
            if(bytes.length<84||bytes.length>100*1024*1024||84L+Integer.toUnsignedLong(java.nio.ByteBuffer.wrap(bytes,80,4).order(java.nio.ByteOrder.LITTLE_ENDIAN).getInt())*50!=bytes.length)throw new IOException("Ungültige STL-Ausgabe.");
        }
        if (saveStep) {
            String encoded = args.getString("base64");
            if (encoded.length() > 4 * ((STEP + 2) / 3)) throw new IOException("STEP-Ausgabe ist größer als 30 MiB.");
            bytes = Base64.decode(encoded, Base64.DEFAULT);
            if (bytes.length > STEP || !new String(bytes, 0, Math.min(bytes.length, 256), StandardCharsets.US_ASCII).contains("ISO-10303-21;")) {
                throw new IOException("Ungültige STEP-Ausgabe.");
            }
        }
        if (saveDrawing) {
            String svg = args.getString("text");
            bytes = svg.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > SKETCH || !svg.startsWith("<svg xmlns=\"http://www.w3.org/2000/svg\"") ||
                    !svg.endsWith("</svg>")) throw new IOException("Ungültige SVG-Zeichnung oder Datei größer als 8 MiB.");
        }
        Pending next=new Pending(id,action,bytes,reply);
        if (savePack) {
            next.packageFile = packages.file(args.getString("sourceId"));
            if (next.packageFile.length() < 64) throw new IOException("Ungültiges Geometriepaket.");
        }
        if (saveBinary) next.packageFile = packages.exportFile(args.getString("sourceId"), binaryFormat);
        runOnUiThread(()->{try{
            if(picker!=null || sketchPhotoRead!=null)throw new IOException("Eine Dateiauswahl läuft bereits.");picker=next;
            Intent intent=new Intent(save?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(saveStep?"application/step":saveDrawing?"image/svg+xml":save?"application/octet-stream":"*/*");
            if ("glb".equals(binaryFormat)) intent.setType("model/gltf-binary");
            intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                    | Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (openPhoto) {
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "application/pdf"});
                intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            }
            if (save) {
                String name = args.optString("name", saveCad || savePack ? "Formnaro-Projekt" : saveStep ? "STEP-Körper" : saveDrawing ? "Zeichnung" : "Mini-Projekt")
                        .replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "-");
                if (saveCad && name.toLowerCase(Locale.ROOT).endsWith(".ocad")) {
                    name = name.substring(0, name.length() - 5);
                    if (name.trim().isEmpty()) name = "Formnaro-Projekt";
                }
                if (saveStep && isStepName(name)) name = name.substring(0, name.lastIndexOf('.'));
                if (saveStep && name.trim().isEmpty()) name = "STEP-Körper";
                if (saveDrawing && name.toLowerCase(Locale.ROOT).endsWith(".svg")) name = name.substring(0, name.length() - 4);
                if (saveDrawing && name.trim().isEmpty()) name = "Zeichnung";
                if (savePack) {
                    name = name.replaceFirst("(?i)\\.(?:fnpack|ocad)$", "");
                    if (name.trim().isEmpty()) name = "Formnaro-Projekt";
                }
                if (saveBinary) {
                    if (name.toLowerCase(Locale.ROOT).endsWith("." + binaryFormat))
                        name = name.substring(0, name.lastIndexOf('.'));
                    if (name.trim().isEmpty()) name = "Formnaro-Teil";
                }
                if (name.length() > 90) name = name.substring(0, 90);
                String extension = saveBinary ? "." + binaryFormat : saveCad ? ".ocad" : savePack ? ".fnpack" : saveStep ? ".step" : saveDrawing ? ".svg" : action.equals("saveProject") ? ".fmini" : ".stl";
                intent.putExtra(Intent.EXTRA_TITLE, saveSketch ? "Tablet-Skizze.ocad" : name + extension);
                if (saveSketch || saveCad) {
                    Uri documents = DocumentsContract.buildDocumentUri(
                            "com.android.externalstorage.documents", "primary:Documents");
                    intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, documents);
                }
            }
            startActivityForResult(intent,41);
        }catch(Exception e){if(picker==next)picker=null;fail(reply,id,e);}});
    }
    private void scanPcQr(int id,JavaScriptReplyProxy reply){
        try{
            if(pcQr!=null||picker!=null)throw new IOException("Eine Kamera oder Dateiauswahl ist bereits geöffnet.");
            if(!getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_CAMERA_ANY))
                throw new IOException("Keine Kamera verfügbar. Den Kopplungscode manuell eingeben.");
            pcQr=new Pending(id,"scanPcQr",null,reply);
            if(checkSelfPermission(android.Manifest.permission.CAMERA)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
                requestPermissions(new String[]{android.Manifest.permission.CAMERA},PC_CAMERA_PERMISSION);
                return;
            }
            launchPcQr();
        }catch(Exception e){
            if(pcQr!=null&&pcQr.id==id)pcQr=null;
            fail(reply,id,e);
        }
    }
    private void launchPcQr(){
        try{
            Intent scanner=new com.google.zxing.integration.android.IntentIntegrator(this)
                .setDesiredBarcodeFormats(com.google.zxing.integration.android.IntentIntegrator.QR_CODE)
                .setPrompt("QR-Code aus Formnaro am PC scannen")
                .setOrientationLocked(false).setBeepEnabled(false).createScanIntent();
            startActivityForResult(scanner,PC_QR_REQUEST);
        }catch(Exception e){
            Pending pending=pcQr;pcQr=null;
            if(pending!=null)fail(pending.reply,pending.id,e);
        }
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request!=PC_CAMERA_PERMISSION||pcQr==null)return;
        if(results.length==1&&results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED){
            launchPcQr();
            return;
        }
        Pending pending=pcQr;pcQr=null;
        try{respond(pending.reply,pending.id,ok().put("canceled",true));}
        catch(Exception e){fail(pending.reply,pending.id,e);}
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==PC_QR_REQUEST){
            Pending pending=pcQr;pcQr=null;
            if(pending==null)return;
            try{
                String code=result==RESULT_OK&&data!=null?data.getStringExtra("SCAN_RESULT"):null;
                if(code==null){respond(pending.reply,pending.id,ok().put("canceled",true));return;}
                if(code.length()>405||!code.matches("FMP1\\.[A-Za-z0-9_-]+"))
                    throw new IOException("Dieser QR-Code gehört zu keiner Formnaro-PC-Einladung.");
                respond(pending.reply,pending.id,ok().put("code",code));
            }catch(Exception e){fail(pending.reply,pending.id,e);}
            return;
        }
        if(request!=41||picker==null)return;Pending p=picker;picker=null;
        if(result!=RESULT_OK||data==null||data.getData()==null){try{respond(p.reply,p.id,new JSONObject().put("ok",false));}catch(Exception ignored){}return;}
        Uri uri=data.getData();
        if (p.action.equals("openSketchPhoto")) {
            sketchPhotoRead = p;
            io.execute(() -> {
                try { openSketchPhoto(p, uri); }
                catch (Exception error) { failSketchPhoto(p, error); }
            });
            return;
        }
        io.execute(()->{try{
            if (p.packageFile != null) {
                try (InputStream in = new FileInputStream(p.packageFile); OutputStream out = getContentResolver().openOutputStream(uri,"wt")) {
                    if (out == null) throw new IOException("Datei nicht schreibbar.");
                    byte[] chunk = new byte[TabletFnpackFiles.CHUNK_BYTES];
                    int length;
                    while ((length = in.read(chunk)) != -1) out.write(chunk,0,length);
                }
                JSONObject saved = ok();
                if (p.action.equals("saveCadFnpack"))
                    rememberRecent(saved, uri, recentName(uri, "Formnaro-Projekt.fnpack"), "cad");
                respond(p.reply, p.id, saved);
            }
            else if(p.bytes!=null){
                try(OutputStream out=getContentResolver().openOutputStream(uri,"wt")){if(out==null)throw new IOException("Datei nicht schreibbar.");out.write(p.bytes);}
                JSONObject saved = ok();
                if (p.action.equals("saveProject")) {
                    rememberRecent(saved, uri, recentName(uri, "Mini-Projekt.fmini"), "mini");
                } else if (p.action.equals("saveCadProject")) {
                    rememberRecent(saved, uri, recentName(uri, "Formnaro-Projekt.ocad"), "cad");
                }
                respond(p.reply, p.id, saved);
            }
            else if (p.action.equals("openCadProject")) {
                JSONObject opened = readCadProject(uri, "Formnaro-Projekt.ocad");
                rememberRecent(opened, uri, opened.optString("name", "Formnaro-Projekt.ocad"), "cad");
                respond(p.reply, p.id, opened);
            }
            else if (p.action.equals("openImport")) respond(p.reply, p.id, readImport(uri));
            else if (p.action.equals("openCadStep")) respond(p.reply, p.id, readStep(uri, documentName(uri, "Import.step")));
            else if (p.action.equals("openTabletSketch")) {
                String name = documentName(uri, "Tablet-Skizze.ocad");
                String lowerName = name.toLowerCase(Locale.ROOT);
                int limit = lowerName.endsWith(".svg") || lowerName.endsWith(".dxf") ? 4 * 1024 * 1024 : SKETCH;
                byte[] bytes = read(getContentResolver().openInputStream(uri), limit);
                respond(p.reply, p.id, ok().put("name", name).put("text", new String(bytes, StandardCharsets.UTF_8)));
            }
            else {
                JSONObject opened = readMiniProject(uri);
                rememberRecent(opened, uri, recentName(uri, "Mini-Projekt.fmini"), "mini");
                respond(p.reply, p.id, opened);
            }
        }catch(Exception e){fail(p.reply,p.id,e);}});
    }
    @Override public boolean dispatchGenericMotionEvent(MotionEvent event) {
        if (web != null && event.getPointerCount() > 0 && (event.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS
                || event.getToolType(0) == MotionEvent.TOOL_TYPE_ERASER)) {
            web.getLocationOnScreen(webScreenPosition);
            return sketchTouch.dispatchHover(event, event.getRawX() - webScreenPosition[0],
                event.getRawY() - webScreenPosition[1], web.getWidth(), web.getHeight(),
                super::dispatchGenericMotionEvent);
        }
        return super.dispatchGenericMotionEvent(event);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused) sketchTouch.clearProximity();
    }

    private void reportPenDrag(int action, float x, float y) {
        if (web == null || web.getWidth() <= 0 || web.getHeight() <= 0) return;
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mini-sketch-pen-drag', {detail:["
            + action + "," + x / web.getWidth() + "," + y / web.getHeight() + "]}))", null);
    }

    private void undoWithPenButton() {
        if (web == null || !hasWindowFocus()) return;
        try {
            // Samsung's user setting for opening Air Command with the pen button.
            if (Settings.System.getInt(getContentResolver(), "air_cmd_with_pen_button", 1) == 0) {
                web.evaluateJavascript("window.dispatchEvent(new Event('mini-sketch-pen-undo'))", null);
            }
        } catch (SecurityException ignored) {
            // Some Android builds do not expose the setting to apps.
        }
    }

    private void reportPenProximity(boolean nearby) {
        if (web != null) {
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('mini-sketch-pen-near',{detail:" + nearby + "}))", null);
        }
    }
    @Override public void onBackPressed(){web.evaluateJavascript("window.dispatchEvent(new Event('mini-back'))",null);}
    @Override protected void onResume() {
        super.onResume();
        // When the plate is installed locally, leave its port free unless the user
        // explicitly selects direct PNG reception in Formnaro.
        if (getPackageManager().getLaunchIntentForPackage(MARKER_CAM_PACKAGE) == null)
            markerCamReceive.start();
    }

    @Override protected void onPause() {
        markerCamReceive.dismissDialog();
        markerCamReceive.stop();
        sketchTouch.clearProximity();
        web.evaluateJavascript("window.dispatchEvent(new Event('mini-background'))", null);
        super.onPause();
    }

    @Override protected void onDestroy(){destroyed=true;markerCamHandler.removeCallbacksAndMessages(null);markerCamReceive.stop();closePdfChoice();closeAiKeyDialog();startupPanel.removeCallbacks(startupTimeout);network.shutdownNow();ai.shutdownNow();io.execute(aiClient::close);io.execute(chatGptLogin::close);io.execute(pcTransfer::close);io.execute(packages::close);io.shutdown();web.destroy();super.onDestroy();}
}

