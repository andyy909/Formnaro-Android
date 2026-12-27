package de.formnaro.mini;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import org.json.JSONObject;

/** Führt KI-Anfragen über feste HTTPS-Ziele aus. Blockiert den aufrufenden Thread. */
final class TabletAiClient {
    static final String DEEPSEEK = "https://api.deepseek.com";
    static final String OPENAI = "https://api.openai.com";
    static final String CHATGPT = "chatgpt";
    static final int MAX_REQUEST = 16 * 1024 * 1024;
    static final int MAX_RESPONSE = 8 * 1024 * 1024;
    private static final String[] PATHS = {"/models", "/chat/completions", "/responses"};
    static final int TIMEOUT_MS = 300_000;
    static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 300_000;
    private static final String REDACTED = "[entfernt]";
    private final TabletAiVault vault;
    private final TabletChatGptLogin chatgpt;
    private final int timeoutMs;
    private final Map<String, Request> active = new ConcurrentHashMap<>();
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(runnable -> {
        Thread thread = new Thread(runnable, "tablet-ai-timeout");
        thread.setDaemon(true);
        return thread;
    });
    private volatile boolean closed;

    TabletAiClient(TabletAiVault vault, TabletChatGptLogin chatgpt) {
        this(vault, chatgpt, TIMEOUT_MS);
    }

    TabletAiClient(TabletAiVault vault, TabletChatGptLogin chatgpt, int timeoutMs) {
        this.vault = vault;
        this.chatgpt = chatgpt;
        this.timeoutMs = timeoutMs > 0 ? timeoutMs : TIMEOUT_MS;
    }

    JSONObject execute(String action, JSONObject args) {
        try {
            if (closed) return error("Die KI-Anfragen sind geschlossen.");
            if (action == null) return error("Unbekannte KI-Aktion.");
            switch (action) {
                case "aiStatus":
                    return status();
                case "aiKeyClear":
                    return keyClear(args);
                case "aiRequest":
                    return request(args);
                case "aiCancel":
                    return cancel(args);
                case "aiChatGptLogin":
                case "aiChatGptCancel":
                case "aiChatGptLogout":
                    return chatGpt(action, args);
                default:
                    return error("Unbekannte KI-Aktion.");
            }
        } catch (Exception failure) {
            return error(text(failure));
        }
    }

    void close() {
        closed = true;
        for (Request request : active.values()) {
            request.cancelled = true;
            closeQuietly(request.stream);
            HttpsURLConnection connection = request.connection;
            if (connection != null) connection.disconnect();
        }
        active.clear();
        timer.shutdownNow();
    }

    private JSONObject status() {
        JSONObject providers = new JSONObject();
        JSONObject deepseek = new JSONObject();
        set(deepseek, "hasKey", vault.has(DEEPSEEK));
        set(providers, DEEPSEEK, deepseek);
        JSONObject openai = new JSONObject();
        set(openai, "hasKey", vault.has(OPENAI));
        set(providers, OPENAI, openai);
        JSONObject result = ok();
        set(result, "providers", providers);
        set(result, "chatgpt", chatgpt == null ? disconnected() : chatgpt.status());
        return result;
    }

    private JSONObject keyClear(JSONObject args) {
        String provider = args == null ? "" : args.optString("provider", "");
        if (!DEEPSEEK.equals(provider) && !OPENAI.equals(provider))
            return error("Unbekannter KI-Anbieter.");
        vault.remove(provider);
        JSONObject result = ok();
        set(result, "hasKey", vault.has(provider));
        return result;
    }

    private JSONObject request(JSONObject args) {
        if (args == null) return error("Ungültige KI-Anfrage.");
        String requestId = args.optString("requestId", "");
        if (!validRequestId(requestId)) return error("Ungültige Anfrage-ID.");
        String provider = args.optString("provider", "");
        String base = base(provider);
        if (base == null) return error("Unbekannter KI-Anbieter.");
        String path = args.optString("path", "");
        if (!validPath(path)) return error("Unbekannter KI-Pfad.");
        Object raw = args.opt("body");
        String body;
        if (raw == null || raw == JSONObject.NULL) {
            body = "";
        } else if (raw instanceof String) {
            body = (String) raw;
        } else {
            // Die Brücke darf den Inhalt auch als JSON-Objekt liefern; gesendet wird kompaktes JSON.
            body = String.valueOf(raw);
        }
        byte[] content = body.getBytes(StandardCharsets.UTF_8);
        if (content.length > MAX_REQUEST) return error("Die KI-Anfrage ist zu groß (höchstens 16 MB).");

        Request request = new Request();
        if (active.putIfAbsent(requestId, request) != null) return error("Diese KI-Anfrage läuft bereits.");
        request.deadlineNanos = System.nanoTime() + timeoutMs * 1_000_000L;
        ScheduledFuture<?> watchdog;
        try {
            watchdog = timer.schedule(() -> {
                request.timedOut = true;
                closeQuietly(request.stream);
                HttpsURLConnection connection = request.connection;
                if (connection != null) connection.disconnect();
            }, timeoutMs, TimeUnit.MILLISECONDS);
        } catch (Exception failure) {
            active.remove(requestId, request);
            return error("Die KI-Anfragen sind geschlossen.");
        }
        try {
            if (request.cancelled) return cancelled();
            if (request.timedOut) return timedOut();
            String secret;
            if (CHATGPT.equals(provider)) {
                if (chatgpt == null) return error("ChatGPT ist nicht verbunden.");
                try {
                    secret = chatgpt.token();
                } catch (Exception failure) {
                    if (request.cancelled) return cancelled();
                    if (request.timedOut) return timedOut();
                    return error(loginText(failure));
                }
                if (secret == null || secret.isEmpty()) return error("ChatGPT ist nicht verbunden.");
            } else {
                secret = vault.get(provider);
                if (secret == null) return error("Für diesen Anbieter ist kein Schlüssel gespeichert.");
            }
            if (request.cancelled) return cancelled();
            if (request.timedOut) return timedOut();
            if (!validHeader(secret)) return error("Der gespeicherte Zugangsschlüssel ist ungültig.");
            return send(request, base + path, body, secret);
        } finally {
            watchdog.cancel(false);
            active.remove(requestId, request);
        }
    }

    private JSONObject cancel(JSONObject args) {
        String requestId = args == null ? "" : args.optString("requestId", "");
        if (!validRequestId(requestId)) return error("Ungültige Anfrage-ID.");
        Request request = active.get(requestId);
        if (request == null) return error("Diese KI-Anfrage läuft nicht.");
        request.cancelled = true;
        closeQuietly(request.stream);
        HttpsURLConnection connection = request.connection;
        if (connection != null) connection.disconnect();
        return ok();
    }

    private JSONObject chatGpt(String action, JSONObject args) {
        if (chatgpt == null) return error("ChatGPT ist nicht verbunden.");
        JSONObject state = "aiChatGptLogin".equals(action) ? chatgpt.start(
                args != null && args.optBoolean("newAccount"),
                args != null && args.optBoolean("chooseBrowser"),
                args != null && args.optBoolean("restart"))
                : "aiChatGptCancel".equals(action) ? chatgpt.cancel() : chatgpt.logout();
        JSONObject result = ok();
        set(result, "chatgpt", state);
        return result;
    }

    private JSONObject send(Request request, String address, String body, String secret) {
        HttpsURLConnection connection = null;
        try {
            if (!address.startsWith("https://")) return error("Nur verschlüsselte Verbindungen sind erlaubt.");
            URL url = new URL(address);
            connection = (HttpsURLConnection) url.openConnection();
            request.connection = connection;
            if (request.cancelled) {
                connection.disconnect();
                return cancelled();
            }
            if (request.timedOut) {
                connection.disconnect();
                return timedOut();
            }
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", "Formnaro");
            connection.setRequestProperty("Authorization", "Bearer " + secret);
            boolean writing = !body.isEmpty();
            connection.setRequestMethod(writing ? "POST" : "GET");
            if (writing) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                byte[] content = body.getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(content.length);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(content);
                }
            }
            if (request.cancelled) {
                connection.disconnect();
                return cancelled();
            }
            if (request.timedOut) {
                connection.disconnect();
                return timedOut();
            }
            int status = connection.getResponseCode();
            if (request.cancelled) return cancelled();
            if (request.timedOut) return timedOut();
            if (status < 0) return error("Der KI-Anbieter hat nicht geantwortet.");
            if (status >= 300 && status < 400) {
                JSONObject result = error("Weiterleitungen sind nicht erlaubt.");
                set(result, "status", status);
                return result;
            }
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            request.stream = stream;
            String answer = stream == null ? "" : redact(read(stream, request.deadlineNanos), secret);
            if (request.cancelled) return cancelled();
            if (request.timedOut) return timedOut();
            JSONObject result = ok();
            set(result, "status", status);
            set(result, "body", answer);
            if (status == 401) {
                set(result, "ok", false);
                set(result, "error", "Der Schlüssel wurde abgelehnt. Bitte prüfe ihn in den Einstellungen.");
            } else if (status == 403) {
                set(result, "ok", false);
                set(result, "error", "Der Anbieter verweigert den Zugriff.");
            } else if (status == 429) {
                set(result, "ok", false);
                set(result, "error", "Zu viele Anfragen. Bitte später erneut versuchen.");
            } else if (status < 200 || status >= 300) {
                set(result, "ok", false);
                set(result, "error", "Der KI-Anbieter hat mit Status " + status + " geantwortet.");
            }
            return result;
        } catch (Exception failure) {
            if (request.cancelled) return cancelled();
            if (request.timedOut || failure instanceof SocketTimeoutException) return timedOut();
            return error(redact(text(failure), secret));
        } finally {
            request.stream = null;
            request.connection = null;
            if (connection != null) connection.disconnect();
        }
    }

    static String read(InputStream stream) throws Exception {
        return read(stream, Long.MAX_VALUE);
    }

    static String read(InputStream stream, long deadlineNanos) throws Exception {
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (System.nanoTime() > deadlineNanos)
                    throw new IllegalStateException("Zeitüberschreitung bei der KI-Anfrage.");
                total += count;
                if (total > MAX_RESPONSE) throw new IllegalStateException("Die Antwort ist zu groß (höchstens 8 MB).");
                output.write(buffer, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    static String redact(String text, String secret) {
        if (text == null || secret == null || secret.isEmpty()) return text;
        String result = text;
        // Server spiegeln Schlüssel in JSON-Antworten maskiert zurück (" und \ sind dort
        // zwingend maskiert, / je nach Serialisierer). Auch diese Formen ersetzen.
        String escaped = jsonEscape(secret, false);
        if (!escaped.equals(secret)) result = result.replace(escaped, REDACTED);
        String slashed = jsonEscape(secret, true);
        if (!slashed.equals(secret) && !slashed.equals(escaped)) result = result.replace(slashed, REDACTED);
        return result.replace(secret, REDACTED);
    }

    private static String jsonEscape(String value, boolean slash) {
        StringBuilder out = new StringBuilder(value.length() + 8);
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '"') out.append("\\\"");
            else if (c == '\\') out.append("\\\\");
            else if (slash && c == '/') out.append("\\/");
            else out.append(c);
        }
        return out.toString();
    }

    private static void closeQuietly(Closeable stream) {
        if (stream == null) return;
        try {
            stream.close();
        } catch (IOException ignored) {
        }
    }

    static boolean validRequestId(String requestId) {
        if (requestId == null || requestId.isEmpty() || requestId.length() > 80) return false;
        for (int i = 0; i < requestId.length(); i++) {
            char c = requestId.charAt(i);
            boolean allowed = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-';
            if (!allowed) return false;
        }
        return true;
    }

    static String base(String provider) {
        if (DEEPSEEK.equals(provider)) return DEEPSEEK;
        if (OPENAI.equals(provider) || CHATGPT.equals(provider)) return OPENAI + "/v1";
        return null;
    }

    static boolean validPath(String path) {
        if (path == null) return false;
        for (String allowed : PATHS) {
            if (allowed.equals(path)) return true;
        }
        return false;
    }

    private static boolean validHeader(String secret) {
        if (secret == null || secret.isEmpty()) return false;
        for (int i = 0; i < secret.length(); i++) {
            if (secret.charAt(i) < 0x20 || secret.charAt(i) == 0x7f) return false;
        }
        return true;
    }

    private static String text(Exception failure) {
        if (failure instanceof IllegalStateException || failure instanceof IllegalArgumentException) {
            String message = failure.getMessage();
            if (message != null && !message.isEmpty()) return message;
        }
        return "Die KI-Anfrage ist fehlgeschlagen.";
    }

    private String loginText(Exception failure) {
        if (failure instanceof UnknownHostException || failure instanceof SocketException
                || failure instanceof SocketTimeoutException || failure instanceof SSLException)
            return "Der Anmeldedienst ist nicht erreichbar.";
        // Fehlertexte der Anmeldung können ein Token enthalten. Nur die für die
        // Oberfläche bestimmte Meldung aus dem Anmeldestatus darf zurückgehen.
        if (chatgpt != null) {
            try {
                JSONObject state = chatgpt.status();
                if (state != null) {
                    String message = state.optString("message", "");
                    if (!message.isEmpty()) return message;
                }
            } catch (Exception ignored) {
            }
        }
        return "Bitte über die KI-Einstellungen mit ChatGPT anmelden.";
    }

    private static JSONObject ok() {
        JSONObject result = new JSONObject();
        set(result, "ok", true);
        return result;
    }

    private static JSONObject error(String message) {
        JSONObject result = new JSONObject();
        set(result, "ok", false);
        set(result, "error", message);
        return result;
    }

    private static JSONObject cancelled() {
        return error("KI-Anfrage abgebrochen.");
    }

    private static JSONObject timedOut() {
        return error("Zeitüberschreitung bei der KI-Anfrage.");
    }

    private static JSONObject disconnected() {
        JSONObject state = new JSONObject();
        set(state, "connected", false);
        set(state, "pending", false);
        set(state, "email", "");
        set(state, "message", "ChatGPT ist nicht verbunden.");
        return state;
    }

    private static void set(JSONObject target, String name, Object value) {
        try {
            target.put(name, value);
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    private static final class Request {
        volatile HttpsURLConnection connection;
        volatile InputStream stream;
        long deadlineNanos;
        volatile boolean cancelled;
        volatile boolean timedOut;
    }
}
