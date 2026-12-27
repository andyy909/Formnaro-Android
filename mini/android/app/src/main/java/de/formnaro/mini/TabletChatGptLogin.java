package de.formnaro.mini;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.RSAPublicKeySpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Public-client ChatGPT login for the tablet.
 *
 * <p>Mirrors the Windows flow: fixed OpenAI addresses, PKCE S256, state, nonce,
 * a stable host id and the {@code dynamic_agent_client} registration. The system
 * browser finishes the login; the app receives exactly one GET on a loopback
 * socket. Tokens, account and client id live only in {@link TabletAiVault}.</p>
 */
final class TabletChatGptLogin {
    private static final String ISSUER = "https://auth.openai.com";
    private static final String RESOURCE = "https://api.openai.com/v1";
    private static final String SCOPES =
            "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
    private static final String AUTHORIZE = ISSUER + "/api/accounts/authorize";
    private static final String TOKENS = ISSUER + "/api/accounts/oauth/token";
    private static final String DISCOVERY = ISSUER + "/.well-known/openid-configuration";
    private static final String CALLBACK_PATH = "/auth/callback";
    private static final String DYNAMIC_CLIENT = "dynamic_agent_client";
    private static final String VAULT_KEY = "chatgpt.session";
    private static final int MAX_REQUEST = 16 * 1024;
    private static final int MAX_JSON = 1024 * 1024;
    private static final int MAX_FORM = 64 * 1024;
    private static final String LOGIN_REQUIRED = "Bitte über die KI-Einstellungen mit ChatGPT anmelden.";
    private static final String UNREACHABLE = "OpenAI-Anmeldedienst nicht erreichbar.";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Activity activity;
    private final TabletAiVault vault;
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "formnaro-chatgpt-timeout");
        thread.setDaemon(true);
        return thread;
    });
    /** Serializes every read-modify-write of the single vault entry, including refreshes. */
    private final Object accountLock = new Object();
    private final Object stateLock = new Object();
    private volatile Pending pending;
    private volatile String message = "";
    private volatile boolean closed;

    TabletChatGptLogin(Activity activity, TabletAiVault vault) {
        this.activity = activity;
        this.vault = vault;
    }

    /** Login state for the settings page. Never contains tokens. */
    JSONObject status() {
        JSONObject account = null;
        String problem = null;
        try {
            account = readAccount();
        } catch (Exception error) {
            problem = error.getMessage();
        }
        try {
            Pending current = pending;
            boolean connected = account != null && validText(account.optString("accessToken"))
                    && hasScope(account, "chatgpt.tokens.use.direct");
            return new JSONObject()
                    .put("connected", connected)
                    .put("registered", account != null && issuedClientId(account.optString("clientId")))
                    .put("pending", current != null)
                    .put("callbackReceived", current != null && current.claimed)
                    .put("email", account == null ? "" : account.optString("email"))
                    .put("message", problem == null ? message : problem);
        } catch (Exception error) {
            return new JSONObject();
        }
    }

    /** Opens the browser and waits for the loopback callback. */
    JSONObject start(boolean newAccount, boolean chooseBrowser, boolean restart) {
        if (closed) {
            message = "ChatGPT-Anmeldung ist nicht verfügbar.";
            return status();
        }
        if (restart) {
            Pending running;
            synchronized (stateLock) {
                running = pending;
                if (running != null && running.claimed) return status();
                if (running != null) {
                    newAccount = running.newAccount;
                    finish(running, "Anmeldung wird neu gestartet.");
                }
            }
        }
        final Pending login;
        try {
            login = prepareLogin(newAccount);
        } catch (Exception error) {
            message = error.getMessage() == null ? "Anmeldung konnte nicht gestartet werden."
                    : error.getMessage();
            return status();
        }
        boolean refused;
        synchronized (stateLock) {
            refused = closed || pending != null;
            if (!refused) pending = login;
        }
        if (refused) {
            closeQuietly(login.server);
            message = closed ? "ChatGPT-Anmeldung ist nicht verfügbar." : "Eine Anmeldung läuft bereits.";
            return status();
        }
        try {
            if (login.freshHost) {
                synchronized (accountLock) {
                    JSONObject account = readAccount();
                    if (account == null) account = new JSONObject().put("version", 1);
                    account.put("hostId", login.hostId);
                    persist(account);
                }
            }
            login.timer = timer.schedule(() -> finish(login, "Anmeldung abgelaufen. Bitte erneut starten."),
                    TimeUnit.MINUTES.toMillis(10), TimeUnit.MILLISECONDS);
            Thread serving = new Thread(() -> serve(login), "formnaro-chatgpt-accept");
            serving.setDaemon(true);
            serving.start();
            String address = authorizeUrl(login);
            boolean opened = false;
            synchronized (stateLock) {
                if (pending == login && !login.closed) {
                    message = "Anmeldung im Browser abschließen …";
                    openBrowser(login, address, chooseBrowser);
                    opened = true;
                }
            }
            if (!opened) {
                if (login.timer != null) login.timer.cancel(false);
                return status();
            }
        } catch (Exception error) {
            finish(login, "Anmeldung konnte nicht gestartet werden.");
        }
        return status();
    }

    private Pending prepareLogin(boolean newAccount) throws Exception {
        JSONObject account = readAccount();
        String hostId = account == null ? "" : account.optString("hostId");
        boolean freshHost = !hostId.startsWith("urn:uuid:");
        if (freshHost) hostId = "urn:uuid:" + UUID.randomUUID();
        Pending login = new Pending(randomToken(), randomToken(), randomToken());
        login.newAccount = newAccount;
        if (!newAccount && account != null && issuedClientId(account.optString("clientId"))) {
            login.clientId = account.getString("clientId");
            login.subject = account.getString("subject");
        }
        ServerSocket server;
        try {
            server = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"));
        } catch (IOException error) {
            throw new IOException("Lokaler Rückkanal konnte nicht geöffnet werden.", error);
        }
        login.server = server;
        login.host = "127.0.0.1:" + server.getLocalPort();
        login.redirect = "http://" + login.host + CALLBACK_PATH;
        login.hostId = hostId;
        login.freshHost = freshHost;
        return login;
    }

    JSONObject cancel() {
        Pending running;
        synchronized (stateLock) {
            running = pending;
        }
        if (running != null) finish(running, "Anmeldung abgebrochen.");
        return status();
    }

    /** Revokes the refresh token and clears local credentials. */
    JSONObject logout() {
        try {
            Pending running = pending;
            if (running != null) finish(running, "Anmeldung abgebrochen.");
            synchronized (accountLock) {
                JSONObject account = readAccount();
                String refresh = account == null ? "" : account.optString("refreshToken");
                boolean confirmed = true;
                if (validText(refresh)) {
                    try {
                        JSONObject document = discovery();
                        Response response = httpStatus(document.getString("revocation_endpoint"),
                                form("token", refresh, "token_type_hint", "refresh_token",
                                        "client_id", account.optString("clientId")), 15000);
                        confirmed = response.status == 200;
                    } catch (Exception error) {
                        confirmed = false;
                    }
                }
                if (account != null) {
                    clearTokens(account);
                    persist(account);
                }
                message = confirmed ? "Abgemeldet."
                        : "Lokal abgemeldet. Widerruf bei OpenAI nicht bestätigt; Zugriff in ChatGPT unter "
                                + "Einstellungen → Nutzung entfernen.";
            }
        } catch (Exception error) {
            message = error.getMessage() == null ? "Abmelden fehlgeschlagen." : error.getMessage();
        }
        return status();
    }

    /** Serialized access token. Refreshes 60 seconds before it expires. */
    String token() throws Exception {
        try {
            return currentToken();
        } catch (Exception error) {
            String text = error.getMessage();
            if (text != null && !text.isEmpty()) message = text;
            throw error;
        }
    }

    private String currentToken() throws Exception {
        synchronized (accountLock) {
            JSONObject account = readAccount();
            String access = account == null ? "" : account.optString("accessToken");
            if (!validText(access)) throw new IOException(LOGIN_REQUIRED);
            if (account.optLong("expiresAt", 0) > System.currentTimeMillis() + 60000) return access;
            String clientId = account.optString("clientId");
            String refresh = account.optString("refreshToken");
            if (!validText(clientId, 256) || !validText(refresh)) {
                clearTokens(account);
                persist(account);
                throw new IOException(LOGIN_REQUIRED);
            }
            Response response;
            try {
                response = exchange(form("grant_type", "refresh_token", "client_id", clientId,
                        "refresh_token", refresh, "resource", RESOURCE));
            } catch (AuthException error) {
                if (error.loginRequired) {
                    message = error.getMessage();
                    clearTokens(account);
                    persist(account);
                }
                throw error;
            }
            String refreshed = optionalIdentityToken(response.body);
            if (refreshed != null) {
                identity(refreshed, clientId, null, account.optString("subject"), System.currentTimeMillis());
            }
            JSONObject credentials = credentials(response.body, account, System.currentTimeMillis());
            for (Iterator<String> names = credentials.keys(); names.hasNext(); ) {
                String key = names.next();
                account.put(key, credentials.get(key));
            }
            persist(account);
            return account.getString("accessToken");
        }
    }

    void close() {
        closed = true;
        Pending running;
        synchronized (stateLock) {
            running = pending;
        }
        if (running != null) finish(running, "Anmeldung abgebrochen.");
        timer.shutdownNow();
    }

    private JSONObject readAccount() throws Exception {
        if (!vault.has(VAULT_KEY)) return null;
        String stored = vault.get(VAULT_KEY);
        if (!validText(stored, 256 * 1024)) throw new IOException("ChatGPT-Anmeldung kann auf diesem Gerät nicht gelesen werden.");
        try {
            JSONObject account = new JSONObject(stored);
            if (account.optInt("version", 0) != 1) throw new IOException();
            String hostId = account.optString("hostId");
            if (!hostId.isEmpty() && !hostId.startsWith("urn:uuid:")) throw new IOException();
            return account;
        } catch (IOException error) {
            throw new IOException("ChatGPT-Anmeldung kann auf diesem Gerät nicht gelesen werden.", error);
        } catch (Exception error) {
            throw new IOException("ChatGPT-Anmeldung kann auf diesem Gerät nicht gelesen werden.", error);
        }
    }

    private void persist(JSONObject account) throws Exception {
        vault.put(VAULT_KEY, account.toString());
    }

    private void openBrowser(Pending login, String address, boolean chooseBrowser) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(address));
        activity.runOnUiThread(() -> {
            synchronized (stateLock) {
                if (pending != login || login.closed) return;
            }
            try {
                activity.startActivity(chooseBrowser ? Intent.createChooser(intent, "Browser für ChatGPT auswählen") : intent);
            } catch (Exception error) {
                finish(login, "Anmeldebrowser konnte nicht geöffnet werden. Bitte den Standardbrowser prüfen.");
            }
        });
    }

    private void serve(Pending login) {
        ExecutorService workers = Executors.newFixedThreadPool(4, task -> {
            Thread thread = new Thread(task, "formnaro-chatgpt-callback");
            thread.setDaemon(true);
            return thread;
        });
        login.workers = workers;
        try {
            while (pending == login && !login.closed) {
                Socket client;
                try {
                    login.server.setSoTimeout(1000);
                    client = login.server.accept();
                } catch (SocketTimeoutException timeout) {
                    continue;
                } catch (IOException ended) {
                    return;
                }
                try {
                    workers.execute(() -> {
                        try {
                            handle(login, client);
                        } catch (Exception error) {
                            send(client, 400, "Ungültige Rückmeldung.");
                        } finally {
                            closeQuietly(client);
                        }
                    });
                } catch (RejectedExecutionException stopped) {
                    closeQuietly(client);
                }
            }
        } finally {
            workers.shutdown();
        }
    }

    private void handle(Pending login, Socket client) throws Exception {
        client.setSoTimeout((int) CALLBACK_READ_MS);
        String head = readHead(client);
        if (head == null) {
            send(client, 400, "Ungültige Rückmeldung.");
            return;
        }
        String[] lines = head.split("\r?\n");
        String[] request = lines.length == 0 ? new String[0] : lines[0].split(" ");
        if (request.length != 3) {
            send(client, 400, "Ungültige Rückmeldung.");
            return;
        }
        String host = "";
        boolean hostSeen = false;
        for (int line = 1; line < lines.length; line++) {
            int colon = lines[line].indexOf(':');
            if (colon > 0 && "host".equalsIgnoreCase(lines[line].substring(0, colon).trim())) {
                if (hostSeen) {
                    send(client, 404, "Nicht gefunden.");
                    return;
                }
                hostSeen = true;
                host = lines[line].substring(colon + 1).trim();
            }
        }
        Callback callback = readCallback(request[0], request[1], host, login.host, login.state);
        if (callback.status != 0) {
            send(client, callback.status, callback.error);
            return;
        }
        boolean accepted;
        synchronized (stateLock) {
            accepted = pending == login && !login.claimed;
            if (accepted) login.claimed = true;
        }
        if (!accepted) {
            send(client, 409, "Diese Anmeldung wurde bereits verarbeitet.");
            return;
        }
        boolean browserAcknowledged = false;
        try {
            if (callback.params.containsKey("error")) {
                if ("subscription_sharing_user_not_eligible".equals(callback.params.get("error"))) {
                    throw new IOException("OpenAI hat die Abo-Nutzung für dieses Konto oder diesen Arbeitsbereich nicht freigegeben.");
                }
                throw new IOException("Anmeldung abgebrochen oder von OpenAI abgelehnt.");
            }
            String clientId = callbackClientId(login.clientId, callback.params.get("client_id"));
            String code = callback.params.get("code");
            if (!validText(code, 8192)) {
                throw new IOException("Unvollständige oder abweichende Kontoregistrierung.");
            }
            message = "Rückmeldung erhalten. Formnaro prüft die Anmeldung …";
            send(client, 200, "Rückmeldung erhalten. Kehre zu Formnaro zurück, um den Anmeldestatus zu sehen.");
            closeQuietly(client);
            browserAcknowledged = true;
            Response exchanged = exchange(form("grant_type", "authorization_code", "client_id", clientId,
                    "code", code, "code_verifier", login.verifier, "redirect_uri", login.redirect,
                    "resource", RESOURCE));
            JSONObject verified = identity(identityToken(exchanged.body), clientId, login.nonce, login.subject,
                    System.currentTimeMillis());
            JSONObject credentials = credentials(exchanged.body, null, System.currentTimeMillis());
            synchronized (accountLock) {
                if (pending != login || login.closed) return;
                JSONObject previous = readAccount();
                JSONObject account = new JSONObject().put("version", 1);
                account.put("hostId", previous == null ? "" : previous.optString("hostId"));
                account.put("clientId", clientId);
                account.put("subject", verified.getString("subject"));
                account.put("email", verified.getString("email"));
                for (Iterator<String> names = credentials.keys(); names.hasNext(); ) {
                    String key = names.next();
                    account.put(key, credentials.get(key));
                }
                persist(account);
            }
            finish(login, null);
        } catch (Exception error) {
            if (!browserAcknowledged) {
                send(client, 400, "Die Anmeldung konnte nicht abgeschlossen werden. Details stehen in Formnaro.");
            }
            finish(login, error.getMessage() == null ? "Anmeldung fehlgeschlagen." : error.getMessage());
        }
    }

    private void finish(Pending login, String notice) {
        synchronized (stateLock) {
            if (pending != login) return;
            pending = null;
            login.closed = true;
        }
        if (login.timer != null) login.timer.cancel(false);
        closeQuietly(login.server);
        ExecutorService workers = login.workers;
        if (workers != null) workers.shutdownNow();
        message = notice == null ? "ChatGPT-Anmeldung erfolgreich." : notice;
    }

    private static void closeQuietly(Closeable closeable) {
        if (closeable == null) return;
        try {
            closeable.close();
        } catch (IOException ignored) {
            // Already closed.
        }
    }

    private JSONObject identity(String token, String clientId, String nonce, String subject, long nowMillis)
            throws Exception {
        JSONObject document = discovery();
        Response response = http(document.getString("jwks_uri"), null, 20000);
        if (response.status != 200) throw new IOException("Anmeldesignatur konnte nicht geprüft werden.");
        JSONArray keys = response.body.optJSONArray("keys");
        return verifyIdentity(token, keys == null ? new JSONArray() : keys, clientId, nonce, subject, nowMillis);
    }

    private static JSONObject discovery() throws Exception {
        Response response = http(DISCOVERY, null, 20000);
        if (response.status != 200) throw new IOException("OpenAI-Anmeldedienst nicht erreichbar.");
        JSONObject document = response.body;
        if (!ISSUER.equals(document.optString("issuer"))) throw new IOException("Falscher Anmeldedienst.");
        for (String name : new String[] {"jwks_uri", "revocation_endpoint"}) {
            if (!sameIssuer(document.optString(name))) throw new IOException("Ungültiger Anmeldedienst.");
        }
        return document;
    }

    private static boolean sameIssuer(String address) {
        try {
            URL url = new URL(address);
            return "https".equals(url.getProtocol()) && "auth.openai.com".equals(url.getHost())
                    && (url.getPort() == -1 || url.getPort() == 443)
                    && url.getUserInfo() == null && url.getRef() == null;
        } catch (Exception error) {
            return false;
        }
    }

    private static Response exchange(String body) throws Exception {
        Response response = http(TOKENS, body, 30000);
        if (response.status < 200 || response.status >= 300) {
            if ("invalid_grant".equals(response.body.optString("error"))) {
                throw new AuthException("ChatGPT-Anmeldung abgelaufen. Bitte erneut anmelden.", true);
            }
            if ("subscription_sharing_user_not_eligible".equals(response.body.optString("error"))) {
                throw new AuthException("OpenAI hat die Abo-Nutzung für dieses Konto oder diesen Arbeitsbereich nicht freigegeben.", false);
            }
            throw new AuthException("ChatGPT-Anmeldung fehlgeschlagen (HTTP " + response.status + ").", false);
        }
        return response;
    }

    private static Response http(String address, String body, int readTimeoutMillis) throws Exception {
        return http(address, body, readTimeoutMillis, true);
    }

    /** Like {@link #http}, but the response body is not required (RFC 7009 revocation). */
    private static Response httpStatus(String address, String body, int readTimeoutMillis) throws Exception {
        return http(address, body, readTimeoutMillis, false);
    }

    private static Response http(String address, String body, int readTimeoutMillis, boolean parseBody)
            throws Exception {
        URL url;
        try {
            url = new URL(address);
        } catch (Exception error) {
            throw new IOException("Ungültiger Anmeldedienst.");
        }
        if (!"https".equals(url.getProtocol()) || !"auth.openai.com".equals(url.getHost())
                || (url.getPort() != -1 && url.getPort() != 443) || url.getUserInfo() != null) {
            throw new IOException("Ungültiger Anmeldedienst.");
        }
        HttpsURLConnection connection;
        try {
            connection = (HttpsURLConnection) url.openConnection(java.net.Proxy.NO_PROXY);
        } catch (IOException error) {
            throw new IOException(UNREACHABLE, error);
        }
        try {
            int status;
            InputStream stream;
            byte[] form = null;
            if (body != null) {
                form = body.getBytes(StandardCharsets.UTF_8);
                if (form.length > MAX_FORM) throw new IOException("Anmeldeanfrage zu groß.");
            }
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(readTimeoutMillis);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept", "application/json");
                if (form != null) {
                    connection.setRequestMethod("POST");
                    connection.setDoOutput(true);
                    connection.setFixedLengthStreamingMode(form.length);
                    connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(form);
                    }
                }
                status = connection.getResponseCode();
                stream = status >= 200 && status < 300
                        ? connection.getInputStream() : connection.getErrorStream();
            } catch (IOException error) {
                throw new IOException(UNREACHABLE, error);
            }
            return response(status, stream, parseBody);
        } finally {
            connection.disconnect();
        }
    }

    /** Reads a response body only when the endpoint promises JSON. */
    static Response response(int status, InputStream stream, boolean parseBody) throws Exception {
        return new Response(status, parseBody ? json(stream) : discard(stream));
    }

    private static JSONObject discard(InputStream stream) {
        closeQuietly(stream);
        return new JSONObject();
    }

    static JSONObject json(InputStream input) throws Exception {
        if (input == null) throw new IOException("Ungültige Antwort von OpenAI.");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (InputStream stream = input) {
            byte[] buffer = new byte[4096];
            while (true) {
                int size;
                try {
                    size = stream.read(buffer);
                } catch (IOException error) {
                    throw new IOException(UNREACHABLE, error);
                }
                if (size < 0) break;
                if (output.size() + size > MAX_JSON) throw new IOException("OpenAI-Antwort zu groß.");
                output.write(buffer, 0, size);
            }
        }
        try {
            return new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8));
        } catch (Exception error) {
            throw new IOException("Ungültige Antwort von OpenAI.");
        }
    }

    private static String readHead(Socket socket) throws IOException {
        InputStream input = socket.getInputStream();
        ByteArrayOutputStream received = new ByteArrayOutputStream();
        byte[] buffer = new byte[1024];
        long deadline = System.currentTimeMillis() + CALLBACK_READ_MS;
        int total = 0;
        while (total < MAX_REQUEST) {
            if (System.currentTimeMillis() > deadline) throw new IOException("Zeitüberschreitung.");
            int size = input.read(buffer, 0, Math.min(buffer.length, MAX_REQUEST - total));
            if (size < 0) break;
            received.write(buffer, 0, size);
            total += size;
            String text = new String(received.toByteArray(), StandardCharsets.ISO_8859_1);
            int end = text.indexOf("\r\n\r\n");
            if (end < 0) end = text.indexOf("\n\n");
            if (end >= 0) return text.substring(0, end);
        }
        if (total >= MAX_REQUEST) throw new IOException("Anfrage zu groß.");
        return total == 0 ? null : new String(received.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private static void send(Socket socket, int status, String text) {
        try {
            byte[] body = text.getBytes(StandardCharsets.UTF_8);
            String reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 404 ? "Not Found"
                    : status == 409 ? "Conflict" : "Error";
            String head = "HTTP/1.1 " + status + " " + reason + "\r\n"
                    + "Content-Type: text/plain; charset=utf-8\r\n"
                    + "Cache-Control: no-store\r\n"
                    + "Referrer-Policy: no-referrer\r\n"
                    + "Content-Security-Policy: default-src 'none'\r\n"
                    + "Content-Length: " + body.length + "\r\n"
                    + "Connection: close\r\n\r\n";
            OutputStream output = socket.getOutputStream();
            output.write(head.getBytes(StandardCharsets.US_ASCII));
            output.write(body);
            output.flush();
        } catch (IOException ignored) {
            // The browser gave up; the login state is unchanged.
        }
    }

    private static boolean issuedClientId(String clientId) {
        return validText(clientId, 256) && !DYNAMIC_CLIENT.equals(clientId);
    }

    static String callbackClientId(String pendingClientId, String returnedClientId) throws IOException {
        if (DYNAMIC_CLIENT.equals(pendingClientId)) {
            if (issuedClientId(returnedClientId)) return returnedClientId;
        } else if (issuedClientId(pendingClientId) &&
                (returnedClientId == null || pendingClientId.equals(returnedClientId))) {
            return pendingClientId;
        }
        throw new IOException("Unvollständige oder abweichende Kontoregistrierung.");
    }

    private static String authorizeUrl(Pending login) throws Exception {
        StringBuilder query = new StringBuilder();
        append(query, "client_id", login.clientId);
        if (DYNAMIC_CLIENT.equals(login.clientId)) append(query, "agent_name_hint", "Formnaro");
        append(query, "ext_agent_host_id", login.hostId);
        append(query, "response_type", "code");
        append(query, "redirect_uri", login.redirect);
        append(query, "scope", SCOPES);
        append(query, "resource", RESOURCE);
        append(query, "state", login.state);
        append(query, "nonce", login.nonce);
        append(query, "code_challenge_method", "S256");
        append(query, "code_challenge", pkceChallenge(login.verifier));
        return AUTHORIZE + "?" + query;
    }

    private static void append(StringBuilder query, String name, String value) throws Exception {
        if (query.length() > 0) query.append('&');
        query.append(URLEncoder.encode(name, "UTF-8")).append('=').append(URLEncoder.encode(value, "UTF-8"));
    }

    private static String form(String... pairs) throws Exception {
        StringBuilder body = new StringBuilder();
        for (int index = 0; index < pairs.length; index += 2) {
            if (body.length() > 0) body.append('&');
            body.append(URLEncoder.encode(pairs[index], "UTF-8")).append('=')
                    .append(URLEncoder.encode(pairs[index + 1], "UTF-8"));
        }
        return body.toString();
    }

    private static void clearTokens(JSONObject account) {
        account.remove("accessToken");
        account.remove("refreshToken");
        account.remove("idToken");
    }

    private static boolean hasScope(JSONObject account, String scope) {
        JSONArray scopes = account.optJSONArray("scopes");
        if (scopes == null) return false;
        for (int index = 0; index < scopes.length(); index++) {
            if (scope.equals(scopes.opt(index))) return true;
        }
        return false;
    }

    static boolean validText(String value) {
        return validText(value, 65536);
    }

    static boolean validText(String value, int limit) {
        if (value == null || value.isEmpty() || value.length() > limit) return false;
        for (int index = 0; index < value.length(); index++) {
            char letter = value.charAt(index);
            if (letter == '\r' || letter == '\n') return false;
        }
        return true;
    }

    static String randomToken() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return base64Url(bytes);
    }

    static String pkceChallenge(String verifier) {
        try {
            return base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        } catch (Exception error) {
            throw new IllegalStateException("PKCE konnte nicht berechnet werden.", error);
        }
    }

    private static String base64Url(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    static final class Callback {
        int status;
        String error = "";
        final Map<String, String> params = new LinkedHashMap<>();

        Callback notFound() {
            status = 404;
            error = "Nicht gefunden.";
            return this;
        }

        Callback rejected() {
            status = 400;
            error = "Anmeldung stimmt nicht mit dieser Formnaro-Anfrage überein.";
            return this;
        }
    }

    /** Reads the callback request line and headers without touching Android classes. */
    static Callback readCallback(String method, String target, String host, String expectedHost, String state) {
        Callback result = new Callback();
        if (!"GET".equals(method) || target == null || host == null || !host.equals(expectedHost)) {
            return result.notFound();
        }
        int mark = target.indexOf('?');
        String path = mark < 0 ? target : target.substring(0, mark);
        if (!CALLBACK_PATH.equals(path)) return result.notFound();
        if (mark >= 0) {
            String query = target.substring(mark + 1);
            if (query.indexOf('#') >= 0) return result.rejected();
            for (String pair : query.split("&", -1)) {
                if (pair.isEmpty()) continue;
                int equals = pair.indexOf('=');
                String rawName = equals < 0 ? pair : pair.substring(0, equals);
                String rawValue = equals < 0 ? "" : pair.substring(equals + 1);
                String name;
                String value;
                try {
                    name = URLDecoder.decode(rawName, "UTF-8");
                    value = URLDecoder.decode(rawValue, "UTF-8");
                } catch (Exception error) {
                    return result.rejected();
                }
                if (result.params.containsKey(name)) return result.rejected();
                result.params.put(name, value);
            }
        }
        if (!state.equals(result.params.get("state"))) return result.rejected();
        return result;
    }

    /** Verifies the RS256 identity token against the JWKS keys. No Android classes. */
    static JSONObject verifyIdentity(String token, JSONArray keys, String clientId, String nonce, String subject,
            long nowMillis) throws Exception {
        if (!validText(token)) throw new IOException("Ungültiges Anmeldetoken.");
        String[] parts = token.split("\\.", -1);
        if (parts.length != 3) throw new IOException("Ungültiges Anmeldetoken.");
        JSONObject header;
        JSONObject claims;
        try {
            header = new JSONObject(new String(Base64.getUrlDecoder().decode(parts[0]), StandardCharsets.UTF_8));
            claims = new JSONObject(new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8));
        } catch (Exception error) {
            throw new IOException("Ungültiges Anmeldetoken.");
        }
        boolean signed = "RS256".equals(header.optString("alg")) && !header.has("crit")
                && signedBy(header, keys, parts);
        if (!signed) throw new IOException("Signatur der Anmeldung ungültig.");

        List<String> audience = new ArrayList<>();
        Object claimAudience = claims.opt("aud");
        if (claimAudience instanceof String) {
            audience.add((String) claimAudience);
        } else if (claimAudience instanceof JSONArray) {
            JSONArray list = (JSONArray) claimAudience;
            for (int index = 0; index < list.length(); index++) {
                if (list.opt(index) instanceof String) audience.add((String) list.opt(index));
            }
        }
        Double expires = number(claims, "exp");
        Double notBefore = number(claims, "nbf");
        Double issued = number(claims, "iat");
        double seconds = nowMillis / 1000.0;
        Object subjectClaim = claims.opt("sub");
        String account = subjectClaim instanceof String ? (String) subjectClaim : "";
        Object authorizedParty = claims.opt("azp");
        boolean azpValid;
        if (audience.size() > 1) {
            azpValid = clientId.equals(authorizedParty);
        } else {
            azpValid = authorizedParty == null || authorizedParty == JSONObject.NULL
                    || (authorizedParty instanceof String
                            && (((String) authorizedParty).isEmpty() || clientId.equals(authorizedParty)));
        }
        boolean valid = ISSUER.equals(claims.opt("iss"))
                && audience.contains(clientId)
                && azpValid
                && finite(expires) && expires > seconds
                && (notBefore == null || finite(notBefore) && notBefore <= seconds + 30)
                && finite(issued) && issued <= seconds + 30
                && subjectClaim instanceof String && validText(account, 512)
                && (nonce == null || nonce.equals(claims.opt("nonce")))
                && (subject == null || subject.isEmpty() || subject.equals(subjectClaim));
        if (!valid) throw new IOException("Identität, Konto oder Gültigkeit der Anmeldung stimmt nicht.");
        Object email = claims.opt("email");
        String address = email instanceof String ? (String) email : "";
        if (address.length() > 254) address = address.substring(0, 254);
        return new JSONObject().put("subject", account).put("email", address).put("issuer", ISSUER);
    }

    /** Validates and normalizes an OpenAI token response. No Android classes. */
    static JSONObject credentials(JSONObject data, JSONObject old, long nowMillis) throws Exception {
        JSONArray scopes;
        if (data.opt("scope") instanceof String) {
            scopes = new JSONArray();
            for (String scope : ((String) data.opt("scope")).split("\\s+")) scopes.put(scope);
        } else if (old != null && old.optJSONArray("scopes") != null) {
            scopes = old.getJSONArray("scopes");
        } else {
            scopes = new JSONArray();
        }
        boolean direct = false;
        boolean invoke = false;
        for (int index = 0; index < scopes.length(); index++) {
            Object scope = scopes.opt(index);
            if ("chatgpt.tokens.use.direct".equals(scope)) direct = true;
            if ("resource.invoke".equals(scope)) invoke = true;
        }
        Double expires = number(data, "expires_in");
        Object accessToken = data.opt("access_token");
        Object refreshToken = data.opt("refresh_token");
        if (!(accessToken instanceof String) || !validText((String) accessToken)
                || !(refreshToken instanceof String) || !validText((String) refreshToken)
                || !(data.opt("token_type") instanceof String)
                || !"bearer".equalsIgnoreCase((String) data.opt("token_type"))
                || !finite(expires) || expires <= 0 || !direct || !invoke) {
            throw new IOException("ChatGPT-Abo-Nutzung wurde nicht freigegeben. Bitte in ChatGPT prüfen.");
        }
        Object issued = data.opt("id_token");
        String idToken = issued instanceof String && validText((String) issued, 65536)
                ? (String) issued
                : old == null ? "" : old.optString("idToken");
        return new JSONObject()
                .put("accessToken", accessToken)
                .put("refreshToken", refreshToken)
                .put("idToken", idToken)
                .put("scopes", scopes)
                .put("expiresAt", nowMillis + Math.round(expires * 1000));
    }

    /** Requires a usable identity token and hides English JSON errors. */
    static String identityToken(JSONObject body) throws IOException {
        Object value = body.opt("id_token");
        if (!(value instanceof String) || !validText((String) value)) {
            throw new IOException("Ungültige Antwort von OpenAI.");
        }
        return (String) value;
    }

    /** Returns the identity token of a refresh response, or null when none was sent. */
    static String optionalIdentityToken(JSONObject body) throws IOException {
        if (!body.has("id_token")) return null;
        Object value = body.opt("id_token");
        if (value == null || value == JSONObject.NULL || "".equals(value)) return null;
        return identityToken(body);
    }

    private static boolean signedBy(JSONObject header, JSONArray keys, String[] parts) {
        String kid = header.optString("kid");
        for (int index = 0; index < keys.length(); index++) {
            JSONObject key = keys.optJSONObject(index);
            if (key == null || !kid.equals(key.optString("kid"))) continue;
            if (!"RSA".equals(key.optString("kty"))) continue;
            String use = key.optString("use");
            if (!use.isEmpty() && !"sig".equals(use)) continue;
            String algorithm = key.optString("alg");
            if (!algorithm.isEmpty() && !"RS256".equals(algorithm)) continue;
            return verifySignature(key, parts);
        }
        return false;
    }

    private static boolean verifySignature(JSONObject key, String[] parts) {
        try {
            BigInteger modulus = new BigInteger(1, Base64.getUrlDecoder().decode(key.getString("n")));
            BigInteger exponent = new BigInteger(1, Base64.getUrlDecoder().decode(key.getString("e")));
            PublicKey publicKey = KeyFactory.getInstance("RSA")
                    .generatePublic(new RSAPublicKeySpec(modulus, exponent));
            Signature signature = Signature.getInstance("SHA256withRSA");
            signature.initVerify(publicKey);
            signature.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
            return signature.verify(Base64.getUrlDecoder().decode(parts[2]));
        } catch (Exception error) {
            return false;
        }
    }

    private static Double number(JSONObject json, String name) {
        Object value = json.opt(name);
        return value instanceof Number ? ((Number) value).doubleValue() : null;
    }

    private static boolean finite(Double value) {
        return value != null && Double.isFinite(value);
    }

    private static final long CALLBACK_READ_MS = 5000;

    private static final class Pending {
        final String state;
        final String nonce;
        final String verifier;
        ServerSocket server;
        String host = "";
        String redirect = "";
        String hostId = "";
        String clientId = DYNAMIC_CLIENT;
        String subject;
        boolean newAccount;
        boolean freshHost;
        volatile ScheduledFuture<?> timer;
        volatile ExecutorService workers;
        volatile boolean claimed;
        volatile boolean closed;

        Pending(String state, String nonce, String verifier) {
            this.state = state;
            this.nonce = nonce;
            this.verifier = verifier;
        }
    }

    private static final class AuthException extends IOException {
        private static final long serialVersionUID = 1L;
        final boolean loginRequired;

        AuthException(String message, boolean loginRequired) {
            super(message);
            this.loginRequired = loginRequired;
        }
    }

    static final class Response {
        final int status;
        final JSONObject body;

        Response(int status, JSONObject body) {
            this.status = status;
            this.body = body;
        }
    }
}
