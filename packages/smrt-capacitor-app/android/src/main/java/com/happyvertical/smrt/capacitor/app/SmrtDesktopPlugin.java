package com.happyvertical.smrt.capacitor.app;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import okhttp3.Headers;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okio.BufferedSource;
import org.json.JSONArray;
import org.json.JSONObject;

/** A device credential never leaves the native bridge that holds it. */
@CapacitorPlugin(name = "SmrtDesktop")
public class SmrtDesktopPlugin extends Plugin {
    private static final String DEVICE_HEADER = "x-smrt-mobile-device";
    private static final String PAIRING_HEADER = "x-smrt-phone-pairing";
    private final Map<String, DesktopHttp.Exchange> pending = new ConcurrentHashMap<>();
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(
            2, 2, 15, TimeUnit.SECONDS, new ArrayBlockingQueue<>(16));

    private AndroidSecureStore pairings() {
        return new AndroidSecureStore(getContext(), "smrt_desktop_pairings", "smrt_desktop_pairings_aes256_v1");
    }

    @FunctionalInterface
    private interface Operation {
        JSObject run(DesktopHttp.Exchange exchange) throws Exception;
    }

    private void run(PluginCall call, Operation operation) {
        String requestId = call.getString("requestId");
        if (!DesktopPolicy.isId(requestId)) {
            call.reject("Invalid desktop request.", "desktop_invalid_request");
            return;
        }
        DesktopHttp.Exchange exchange = new DesktopHttp.Exchange();
        if (pending.putIfAbsent(requestId, exchange) != null) {
            call.reject("Invalid desktop request.", "desktop_invalid_request");
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    exchange.check();
                    call.resolve(operation.run(exchange));
                } catch (IOException error) {
                    call.reject("The desktop request could not finish.", "desktop_unavailable");
                } catch (Exception error) {
                    call.reject("The desktop refused the request.", "desktop_request_failed");
                } finally {
                    pending.remove(requestId, exchange);
                }
            });
        } catch (RejectedExecutionException error) {
            pending.remove(requestId, exchange);
            call.reject("Too many desktop requests.", "desktop_busy");
        }
    }

    private static List<String> endpoints(JSONArray values) throws Exception {
        if (values == null || values.length() == 0 || values.length() > 8) {
            throw new IllegalArgumentException();
        }
        List<String> endpoints = new ArrayList<>();
        for (int i = 0; i < values.length(); i++) {
            String endpoint = values.getString(i);
            if (endpoint.length() > 2048) throw new IllegalArgumentException();
            endpoints.add(endpoint);
        }
        return DesktopHttp.directEndpoints(endpoints);
    }

    private static byte[] pin(String value) {
        if (value == null || !value.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException();
        return Base64.decode(value, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    @PluginMethod
    public void pair(PluginCall call) {
        run(call, exchange -> {
            String ticket = call.getString("ticket");
            String pinText = call.getString("pin");
            if (ticket == null || ticket.length() > 8192 || !ticket.matches("[A-Za-z0-9_.-]+")) {
                throw new IllegalArgumentException();
            }
            List<String> endpoints = endpoints(call.getData().optJSONArray("endpoints"));
            byte[] pin = pin(pinText);
            JSONObject input = new JSONObject()
                    .put("ticket", ticket)
                    .put("deviceName", call.getString("deviceName"))
                    .put("mode", "bundled");
            Headers headers = Headers.of("content-type", "application/json");
            try (Response response = DesktopHttp.request(exchange, endpoints, pin, DesktopPolicy.PAIR_PATH,
                    "POST", headers, input.toString().getBytes(StandardCharsets.UTF_8))) {
                if (response.code() != 200) throw new IllegalArgumentException();
                JSONObject answer = new JSONObject(new String(readBody(response.body(), 16384), StandardCharsets.UTF_8));
                String credential = answer.getString("accessToken");
                // Older desktops can accept the ticket but only issue a legacy credential.
                if (!DesktopPolicy.isDeviceToken(credential)) throw new IllegalArgumentException();
                String id = call.getString("requestId");
                JSONObject pairing = new JSONObject()
                        .put("endpoints", new JSONArray(endpoints))
                        .put("pin", pinText)
                        .put("credential", credential);
                exchange.check();
                pairings().write(id, pairing.toString());
                return new JSObject().put("pairingId", id);
            }
        });
    }

    @PluginMethod
    public void request(PluginCall call) {
        run(call, exchange -> {
            String id = call.getString("pairingId");
            String path = call.getString("path");
            String method = call.getString("method");
            if (!DesktopPolicy.isId(id) || !DesktopPolicy.isRequestPath(path) || !DesktopPolicy.isMethod(method)) {
                throw new IllegalArgumentException();
            }
            String stored = pairings().read(id);
            if (stored == null) return missingPairing();
            JSONObject pairing = new JSONObject(stored);
            String credential = pairing.getString("credential");
            if (!DesktopPolicy.isDeviceToken(credential)) throw new IllegalArgumentException();

            Headers.Builder headers = new Headers.Builder().add(DEVICE_HEADER, "Bearer " + credential);
            JSONObject requested = call.getData().optJSONObject("headers");
            if (requested != null) {
                Iterator<String> keys = requested.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    if (!DesktopPolicy.isHeader(key)) throw new IllegalArgumentException();
                    headers.add(key, requested.getString(key));
                }
            }
            byte[] body = decodeBody(call.getString("body"));
            try (Response response = DesktopHttp.request(exchange, endpoints(pairing.getJSONArray("endpoints")),
                    pin(pairing.getString("pin")), path, method, headers.build(), body)) {
                if (response.code() == 401 && "none".equals(response.header(PAIRING_HEADER))) {
                    pairings().remove(id);
                    return missingPairing();
                }
                JSObject answerHeaders = new JSObject();
                for (String name : Arrays.asList("content-type", "retry-after")) {
                    String value = response.header(name);
                    if (value != null) answerHeaders.put(name, value);
                }
                return new JSObject()
                        .put("status", response.code())
                        .put("headers", answerHeaders)
                        .put("body", Base64.encodeToString(readBody(response.body(), DesktopHttp.MAX_BODY_BYTES), Base64.NO_WRAP));
            }
        });
    }

    private static JSObject missingPairing() {
        return new JSObject().put("status", 401)
                .put("headers", new JSObject().put(PAIRING_HEADER, "none"))
                .put("body", "");
    }

    private static byte[] readBody(ResponseBody body, int maxBytes) throws IOException {
        if (body == null) return new byte[0];
        BufferedSource source = body.source();
        if (source.request((long) maxBytes + 1)) throw new IOException("desktop answer is too large");
        return source.readByteArray();
    }

    private static byte[] decodeBody(String text) {
        if (text == null) return null;
        if (text.length() > ((DesktopHttp.MAX_BODY_BYTES + 2) / 3) * 4) throw new IllegalArgumentException();
        byte[] bytes = Base64.decode(text, Base64.NO_WRAP);
        if (bytes.length > DesktopHttp.MAX_BODY_BYTES) throw new IllegalArgumentException();
        return bytes;
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("requestId");
        DesktopHttp.Exchange exchange = id == null ? null : pending.get(id);
        if (exchange != null) exchange.cancel();
        call.resolve();
    }

    @PluginMethod
    public void forget(PluginCall call) {
        String id = call.getString("pairingId");
        if (!DesktopPolicy.isId(id)) {
            call.reject("Invalid desktop pairing.", "desktop_invalid_request");
            return;
        }
        try {
            pairings().remove(id);
            call.resolve();
        } catch (IOException error) {
            call.reject("Could not forget this desktop.", "desktop_storage_failed");
        }
    }

    @Override
    protected void handleOnDestroy() {
        pending.values().forEach(DesktopHttp.Exchange::cancel);
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
