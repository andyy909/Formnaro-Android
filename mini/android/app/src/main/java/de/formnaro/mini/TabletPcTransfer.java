package de.formnaro.mini;

import android.os.Build;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONObject;

/** Private LAN client reachable only through the bundled Android editor. */
final class TabletPcTransfer {
    private static final int MAX_PROJECT = 8 * 1024 * 1024;
    private static final int MAX_FACE_SKETCH_RETURN = 384 * 1024;
    private static final Pattern FACE_SKETCH_ID = Pattern.compile("[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}");
    private static final byte[] EMPTY_BODY = "{}".getBytes(StandardCharsets.UTF_8);
    private final TabletPcPeers peers;
    private Session current;
    private String recovering, connectionError;
    private volatile HttpsURLConnection assistantConnection;
    private volatile String activeAssistantId, cancelledAssistantId;

    private static final class Session {
        final String host, fingerprint;
        final int port;
        String token, rememberedId, name;
        JSONObject target;
        SSLSocketFactory socketFactory;
        boolean assistant, agent, live, connectionStatus, faceSketch;

        Session(String host, int port, String fingerprint) {
            this.host = host;
            this.port = port;
            this.fingerprint = fingerprint;
        }
    }

    private static final class PcStatusException extends IOException {
        final int status;
        PcStatusException(int status, String message) { super(message); this.status = status; }
    }

    private static final class PcIdentityException extends IOException {
        PcIdentityException(Throwable cause) {
            super("Die PC-Identität stimmt nicht. Prüfe die Adresse oder kopple den richtigen PC neu.", cause);
        }
    }

    TabletPcTransfer(TabletPcPeers peers) { this.peers = peers; }

    JSONObject execute(String action, JSONObject args) throws Exception {
        switch (action) {
            case "pcTransferPair": return pair(args.getString("code"), args.optBoolean("remember"));
            case "pcTransferKnown": return new JSONObject().put("ok", true).put("pcs", peers.list());
            case "pcTransferReconnect": return reconnect(args.getString("id"), args.optString("host"));
            case "pcTransferConnection": return watch();
            case "pcTransferConfirmFaceSketch": {
                Session session = requireLive();
                String id = args.getString("id");
                if (!FACE_SKETCH_ID.matcher(id).matches())
                    throw new IOException("Ungültige Flächenskizze.");
                byte[] bytes = new JSONObject().put("id", id).toString().getBytes(StandardCharsets.UTF_8);
                return request(session, "/face-sketch", session.token, bytes, false, null);
            }
            case "pcTransferReturnFaceSketch": {
                Session session = requireLive();
                String id = args.getString("id"), returnId = args.getString("returnId");
                if (!FACE_SKETCH_ID.matcher(id).matches() || !FACE_SKETCH_ID.matcher(returnId).matches())
                    throw new IOException("Ungültige Flächenskizzen-Übergabe.");
                JSONObject payload = new JSONObject().put("id", id).put("returnId", returnId)
                        .put("sketch", args.getJSONObject("sketch"));
                if (args.has("cut")) {
                    JSONObject cut = args.getJSONObject("cut");
                    String mode = cut.getString("mode");
                    JSONObject validated = new JSONObject().put("mode", mode);
                    switch (mode) {
                        case "through":
                            break;
                        case "depth":
                            Object value = cut.opt("depth");
                            if (!(value instanceof Number))
                                throw new IOException("Ungültige Schnitttiefe.");
                            double depth = ((Number) value).doubleValue();
                            if (!(depth >= 0.01 && depth <= 10000))
                                throw new IOException("Eine Schnitttiefe zwischen 0,01 und 10.000 mm eingeben.");
                            validated.put("depth", depth);
                            break;
                        default:
                            throw new IOException("Ungültige Schnittart.");
                    }
                    payload.put("cut", validated);
                }
                byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                if (bytes.length > MAX_FACE_SKETCH_RETURN)
                    throw new IOException("Die Flächenskizze ist zu groß für die PC-Übergabe.");
                return request(session, "/face-sketch-return", session.token, bytes, false, null);
            }
            case "pcTransferForget": {
                String id = args.getString("id");
                if (!id.matches("[0-9a-f]{64}")) throw new IOException("Ungültiger bekannter PC.");
                peers.forget(id);
                if (id.equals(recovering)) clearConnection();
                return new JSONObject().put("ok", true).put("pcs", peers.list());
            }
            case "pcTransferTarget": return state(requireSession());
            case "pcTransferLive": {
                Session session = requireLive();
                return request(session, "/live", session.token, null, false, null);
            }
            case "pcTransferLiveAction": {
                Session session = requireLive();
                byte[] bytes = args.getJSONObject("command").toString().getBytes(StandardCharsets.UTF_8);
                if (bytes.length > 2048) throw new IOException("PC-Steuerungsbefehl ist zu groß.");
                return request(session, "/live", session.token, bytes, false, null);
            }
            case "pcTransferSketch": {
                Session session = requireLive();
                byte[] bytes = args.toString().getBytes(StandardCharsets.UTF_8);
                if (bytes.length > 384 * 1024) throw new IOException("Die Skizze ist für die Übertragung zu groß.");
                return request(session, "/sketch", session.token, bytes, false, null);
            }
            case "pcTransferPart": {
                Session session = requireLive();
                byte[] bytes = args.toString().getBytes(StandardCharsets.UTF_8);
                if (bytes.length > MAX_PROJECT) throw new IOException("Das Teil ist für die Übertragung zu groß.");
                try {
                    return request(session, "/part", session.token, bytes, false, null);
                } catch (PcStatusException error) {
                    boolean declined = error.status >= 400 && error.status < 500;
                    return new JSONObject().put("ok", false).put("declined", declined).put("error", error.getMessage());
                }
            }
            case "pcTransferSendNote": {
                Session session = requireLive();
                byte[] bytes = args.toString().getBytes(StandardCharsets.UTF_8);
                if (bytes.length > 512 * 1024) throw new IOException("Die Skizzenblockseite ist für die Übertragung zu groß.");
                return request(session, "/notes", session.token, bytes, false, null);
            }
            case "pcTransferRefresh": {
                Session session = requireSession();
                session.target = request(session, "/target", session.token, null, false, null).getJSONObject("target");
                return state(session);
            }
            case "pcTransferSend": {
                Session session = requireSession();
                byte[] bytes = args.getString("text").getBytes(StandardCharsets.UTF_8);
                if (bytes.length < 1 || bytes.length > MAX_PROJECT)
                    throw new IOException("Bei der PC-Übergabe sind .ocad-Dateien bis 8 MiB möglich.");
                return request(session, "/project", session.token, bytes, true, null);
            }
            case "pcTransferProvider": {
                Session session = requireAssistant();
                return request(session, "/assistant", session.token, null, false, null);
            }
            case "pcTransferAgent": {
                if (!BuildConfig.PC_AGENT_CHAT_ENABLED)
                    throw new IOException("Der gemeinsame Agentenchat ist in diesem Build deaktiviert.");
                Session session = requireSession();
                if (!session.agent) throw new IOException("Gemeinsamen Agenten am PC freigeben und Tablet neu koppeln.");
                JSONObject command = args.has("command") ? args.getJSONObject("command") : null;
                byte[] data = command == null ? null : command.toString().getBytes(StandardCharsets.UTF_8);
                if (data != null && data.length > 64 * 1024) throw new IOException("KI-Nachricht ist zu groß.");
                return request(session, "/agent-chat", session.token, data, false, null);
            }
            case "pcTransferAsk": return ask(args);
            case "pcTransferDisconnect": clearConnection();return new JSONObject().put("ok", true);
            default: throw new IOException("Unbekannter PC-Befehl.");
        }
    }

    JSONObject cancelAssistant(String id) throws Exception {
        if (!id.matches("[a-f0-9-]{36}")) throw new IOException("Ungültige Anfragekennung.");
        cancelledAssistantId = id;
        HttpsURLConnection connection = assistantConnection;
        if (id.equals(activeAssistantId) && connection != null) connection.disconnect();
        return new JSONObject().put("ok", true);
    }

    void close() {
        HttpsURLConnection connection = assistantConnection;
        if (connection != null) connection.disconnect();
    }

    private JSONObject ask(JSONObject args) throws Exception {
        Session session = requireAssistant();
        String id = args.getString("id");
        if (!id.matches("[a-f0-9-]{36}")) throw new IOException("Ungültige Anfragekennung.");
        byte[] data = args.getJSONObject("input").toString().getBytes(StandardCharsets.UTF_8);
        if (data.length == 0 || data.length > 16000) throw new IOException("CAD-Kontext ist zu groß.");
        activeAssistantId = id;
        try {
            return request(session, "/assistant", session.token, data, false, id);
        } finally {
            activeAssistantId = null;
        }
    }

    private Session requireSession() throws IOException {
        if (current == null) throw new IOException("PC zuerst verbinden.");
        return current;
    }

    private Session requireAssistant() throws IOException {
        Session session = requireSession();
        if (!session.assistant) throw new IOException("Der KI-Anbieter ist für diese Verbindung ausgeschaltet.");
        return session;
    }

    private Session requireLive() throws IOException {
        Session session = requireSession();
        if (!session.live) throw new IOException("PC-Steuerung am PC freigeben.");
        return session;
    }

    private JSONObject pair(String code, boolean remember) throws Exception {
        if (!code.matches("FMP1\\.[A-Za-z0-9_-]{40,400}"))
            throw new IOException("Gültigen Kopplungscode aus Formnaro am PC einfügen.");
        JSONObject data = new JSONObject(new String(Base64.decode(code.substring(5),
                Base64.URL_SAFE | Base64.NO_WRAP), StandardCharsets.UTF_8));
        String host = data.getString("host"), pin = data.getString("fingerprint"), key = data.getString("key");
        int port = data.getInt("port");
        if (!localAddress(host) || port < 1024 || port > 65535 || !pin.matches("[0-9a-f]{64}") ||
                !key.matches("[A-Za-z0-9_-]{43}")) throw new IOException("Ungültiger lokaler Kopplungscode.");
        Session candidate = new Session(host, port, pin);
        String device = Build.MANUFACTURER + " " + Build.MODEL;
        byte[] body = new JSONObject().put("device", device.substring(0, Math.min(device.length(), 80)))
                .put("remember", remember)
                .toString().getBytes(StandardCharsets.UTF_8);
        JSONObject result = request(candidate, "/pair", key, body, false, null);
        populate(candidate, result);
        String deviceKey = result.optString("deviceKey");
        if (!deviceKey.isEmpty()) {
            if (!remember || !deviceKey.matches("[A-Za-z0-9_-]{43}"))
                throw new IOException("Ungültige gespeicherte PC-Freigabe.");
            try {
                peers.remember(pin, candidate.name, host, port, deviceKey);
                candidate.rememberedId = pin;
            } catch (Exception failure) {
                try { request(candidate, "/forget", candidate.token, EMPTY_BODY, false, null); }
                catch (Exception ignored) { /* The PC can revoke the unused grant. */ }
                throw failure;
            }
        }
        return connected(candidate);
    }

    private static void populate(Session candidate, JSONObject result) throws Exception {
        String token = result.getString("token");
        if (!token.matches("[A-Za-z0-9_-]{43}")) throw new IOException("Ungültige PC-Kopplungsantwort.");
        candidate.token = token;
        candidate.target = result.getJSONObject("target");
        candidate.assistant = result.optBoolean("assistant");
        candidate.agent = BuildConfig.PC_AGENT_CHAT_ENABLED && result.optBoolean("agent");
        candidate.live = result.optBoolean("live");
        candidate.connectionStatus = result.optBoolean("connectionStatus");
        candidate.faceSketch = candidate.live && result.optBoolean("faceSketch");
        String name = result.optString("pcName", candidate.host);
        candidate.name = name.isEmpty() || name.length() > 80 ? candidate.host : name;
    }

    private JSONObject connected(Session candidate) throws Exception {
        clearConnection();
        current = candidate;
        return state(candidate);
    }

    private void clearConnection() {
        current = null;
        recovering = null;
        connectionError = null;
    }

    private JSONObject reconnect(String fingerprint, String address) throws Exception {
        if (!fingerprint.matches("[0-9a-f]{64}")) throw new IOException("Ungültiger bekannter PC.");
        JSONObject known = peers.get(fingerprint);
        String oldAddress = known.getString("host");
        String host = address.isEmpty() ? oldAddress : address;
        int port = known.getInt("port");
        String key = known.getString("deviceKey");
        if (!localAddress(host) || port < 1024 || port > 65535 || !key.matches("[A-Za-z0-9_-]{43}"))
            throw new IOException("Eine gültige lokale IPv4-Adresse des bekannten PCs eingeben.");
        Session candidate = new Session(host, port, fingerprint);
        JSONObject response = request(candidate, "/resume", key, EMPTY_BODY, false, null);
        populate(candidate, response);
        if (!host.equals(oldAddress) || !candidate.name.equals(known.optString("name")))
            peers.remember(fingerprint, candidate.name, host, port, key);
        candidate.rememberedId = fingerprint;
        return connected(candidate);
    }

    private JSONObject watch() throws Exception {
        if (current != null) {
            if (!current.connectionStatus) return state(current);
            try {
                String path = current.faceSketch ? "/face-sketch" : "/connection";
                JSONObject response = request(current, path, current.token, null, false, null);
                JSONObject state = state(current);
                if (current.faceSketch) state.put("faceSketchDelivery", response.optJSONObject("delivery"));
                return state;
            } catch (IOException failure) {
                recovering = failure instanceof PcIdentityException ? null : current.rememberedId;
                current = null;
                connectionError = failure instanceof PcIdentityException ? failure.getMessage() : "Verbindung unterbrochen.";
            }
        } else if (recovering != null) {
            try {
                return reconnect(recovering, "");
            } catch (PcStatusException failure) {
                if (failure.status == 403) {
                    recovering = null;
                    connectionError = failure.getMessage();
                }
            } catch (PcIdentityException failure) {
                recovering = null;
                connectionError = failure.getMessage();
            } catch (IOException failure) {
                connectionError = "Verbindung unterbrochen.";
            }
        }
        return new JSONObject().put("ok", true).put("connected", false)
                .put("reconnecting", recovering != null)
                .put("error", connectionError == null ? "" : connectionError);
    }

    private static boolean localAddress(String ip) {
        if (!ip.matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3}")) return false;
        String[] parts = ip.split("\\.");
        int a = Integer.parseInt(parts[0]), b = Integer.parseInt(parts[1]);
        for (String part : parts) if (Integer.parseInt(part) > 255) return false;
        return a == 10 || a == 192 && b == 168 || a == 172 && b >= 16 && b <= 31 || a == 169 && b == 254;
    }

    private static JSONObject state(Session session) throws Exception {
        return new JSONObject().put("ok", true).put("connected", true).put("host", session.host)
                .put("name", session.name).put("rememberedId", session.rememberedId == null ? "" : session.rememberedId)
                .put("target", session.target)
                .put("assistant", session.assistant).put("agent", session.agent).put("live", session.live)
                .put("faceSketch", session.faceSketch);
    }

    private static SSLSocketFactory socketFactory(Session session) throws Exception {
        if (session.socketFactory != null) return session.socketFactory;
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(null, new TrustManager[] {new X509TrustManager() {
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                throw new CertificateException("Nur PC-Serverzertifikate erwartet.");
            }
            public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (chain == null || chain.length == 0) throw new CertificateException("PC-Zertifikat fehlt.");
                chain[0].checkValidity();
                try {
                    byte[] actual = digest(chain[0].getEncoded()).getBytes(StandardCharsets.US_ASCII);
                    if (!MessageDigest.isEqual(actual, session.fingerprint.getBytes(StandardCharsets.US_ASCII)))
                        throw new CertificateException("PC-Zertifikat stimmt nicht mit dem Kopplungscode überein.");
                } catch (Exception failure) {
                    throw new CertificateException(failure);
                }
            }
        }}, null);
        session.socketFactory = ssl.getSocketFactory();
        return session.socketFactory;
    }

    private JSONObject request(Session session, String path, String token, byte[] data, boolean isProject, String assistantId) throws Exception {
        URL url = new URL("https", session.host, session.port, "/tablet/v1" + path);
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection(java.net.Proxy.NO_PROXY);
        try {
            if (assistantId != null) {
                assistantConnection = connection;
                if (assistantId.equals(cancelledAssistantId)) throw new IOException("KI-Anfrage abgebrochen.");
            }
            connection.setSSLSocketFactory(socketFactory(session));
            // The trust manager above authenticates the exact PC certificate even after an IPv4 change.
            connection.setHostnameVerifier((host, tlsSession) -> session.host.equals(host));
            connection.setInstanceFollowRedirects(false);
            boolean liveRequest = path.equals("/live");
            boolean agentRequest = path.equals("/agent-chat");
            boolean faceSketchRequest = path.equals("/face-sketch");
            boolean monitor = path.equals("/connection") || path.equals("/resume") || faceSketchRequest;
            connection.setConnectTimeout(monitor || agentRequest ? 2000 : liveRequest ? 4000 : 8000);
            connection.setReadTimeout(monitor ? 4000 : agentRequest ? 6000 : liveRequest && data == null ? 5000 :
                    path.equals("/pair") || assistantId != null ? 120000 : 40000);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            if (data != null) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(data.length);
                connection.setRequestProperty("Content-Type", isProject ? "application/octet-stream" : "application/json");
                if (isProject) {
                    connection.setRequestProperty("X-Formano-Target", session.target.getString("id"));
                    connection.setRequestProperty("X-Formano-Revision", session.target.getString("revision"));
                    connection.setRequestProperty("X-Formano-Sha256", digest(data));
                }
                try (OutputStream stream = connection.getOutputStream()) { stream.write(data); }
            }
            int status = connection.getResponseCode();
            JSONObject response = json(status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream(),
                    liveRequest ? 1024 * 1024 : agentRequest ? 320 * 1024 : faceSketchRequest ? 65 * 1024 : 16384);
            if (status != 200) throw new PcStatusException(status, response.optString("error", "PC hat die Übergabe abgewiesen."));
            return response.put("ok", true);
        } catch (SSLException error) {
            throw new PcIdentityException(error);
        } finally {
            connection.disconnect();
            if (assistantId != null) assistantConnection = null;
        }
    }

    private static JSONObject json(InputStream input, int limit) throws Exception {
        if (input == null) throw new IOException("PC antwortet nicht. Verbindung im lokalen Netz prüfen.");
        try (InputStream stream = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[2048];
            int size;
            while ((size = stream.read(bytes)) != -1) {
                if (out.size() + size > limit) throw new IOException("Ungültige PC-Antwort.");
                out.write(bytes, 0, size);
            }
            return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
        }
    }

    private static String digest(byte[] bytes) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(bytes);
        char[] alphabet = "0123456789abcdef".toCharArray(), output = new char[hash.length * 2];
        for (int i = 0; i < hash.length; i++) {
            output[i * 2] = alphabet[(hash[i] & 255) >>> 4];
            output[i * 2 + 1] = alphabet[hash[i] & 15];
        }
        return new String(output);
    }
}
