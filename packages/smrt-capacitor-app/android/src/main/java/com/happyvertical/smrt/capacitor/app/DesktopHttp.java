package com.happyvertical.smrt.capacitor.app;

import java.io.IOException;
import java.net.Proxy;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.Collections;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import javax.net.ssl.SSLContext;
import javax.net.ssl.X509TrustManager;
import okhttp3.Call;
import okhttp3.ConnectionPool;
import okhttp3.EventListener;
import okhttp3.Headers;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okio.BufferedSink;

/** One HTTP exchange over the authenticated desktop endpoint in the ticket. */
final class DesktopHttp {
    static final int MAX_BODY_BYTES = 16 * 1024 * 1024;

    static final class Exchange {
        private Call active;
        private boolean cancelled;

        synchronized void cancel() {
            cancelled = true;
            if (active != null) active.cancel();
        }

        synchronized void attach(Call call) throws IOException {
            check();
            active = call;
        }

        synchronized void check() throws IOException {
            if (cancelled) throw new IOException("cancelled");
        }
    }

    /** The SPKI matched is the entire trust decision, as in connection-ticket. */
    private static final class DesktopKey implements X509TrustManager {
        private final byte[] pin;

        DesktopKey(byte[] pin) {
            if (pin.length != 32) throw new IllegalArgumentException();
            this.pin = pin;
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            throw new CertificateException();
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            try {
                if (chain == null || chain.length == 0 ||
                        !MessageDigest.isEqual(pin, MessageDigest.getInstance("SHA-256")
                            .digest(chain[0].getPublicKey().getEncoded()))) {
                    throw new CertificateException("desktop key mismatch");
                }
            } catch (NoSuchAlgorithmException error) {
                throw new CertificateException(error);
            }
        }
    }

    private static final class Transmission extends EventListener {
        boolean started;

        @Override
        public void requestHeadersStart(Call call) {
            started = true;
        }
    }

    private DesktopHttp() {}

    /** OkHttp also has response-driven follow-ups, such as HTTP 503. */
    private static RequestBody oneShot(byte[] bytes, String type) {
        return new RequestBody() {
            @Override
            public MediaType contentType() {
                return type == null ? null : MediaType.get(type);
            }

            @Override
            public long contentLength() {
                return bytes.length;
            }

            @Override
            public void writeTo(BufferedSink sink) throws IOException {
                sink.write(bytes);
            }

            @Override
            public boolean isOneShot() {
                return true;
            }
        };
    }

    private static OkHttpClient transport(byte[] pin, Transmission transmission) throws GeneralSecurityException {
        DesktopKey key = new DesktopKey(pin);
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(null, new X509TrustManager[] { key }, null);
        return new OkHttpClient.Builder()
                .sslSocketFactory(ssl.getSocketFactory(), key)
                // A ticket may name more than one network address for this key.
                .hostnameVerifier((host, session) -> true)
                .protocols(Collections.singletonList(Protocol.HTTP_1_1))
                .proxy(Proxy.NO_PROXY)
                .connectionPool(new ConnectionPool(0, 1, TimeUnit.SECONDS))
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(30, TimeUnit.SECONDS)
                .writeTimeout(30, TimeUnit.SECONDS)
                .callTimeout(60, TimeUnit.SECONDS)
                .followRedirects(false)
                .followSslRedirects(false)
                .retryOnConnectionFailure(false)
                .eventListener(transmission)
                .build();
    }

    static List<String> directEndpoints(List<String> raw) {
        return raw.stream()
                .map(value -> value.startsWith("wss://") ? "https://" + value.substring(6) : value)
                .filter(value -> value.startsWith("https://"))
                .filter(value -> {
                    HttpUrl url = HttpUrl.parse(value);
                    return url != null && url.isHttps() &&
                            url.username().isEmpty() && url.password().isEmpty() &&
                            url.encodedPath().equals("/") && url.query() == null && url.fragment() == null;
                })
                .collect(Collectors.toList());
    }

    static Response request(
            Exchange exchange, List<String> endpoints, byte[] pin, String path,
            String method, Headers headers, byte[] bytes) throws IOException, GeneralSecurityException {
        for (String endpoint : endpoints) {
            exchange.check();
            HttpUrl base = HttpUrl.get(endpoint);
            HttpUrl url = base.resolve(path);
            if (url == null || !url.host().equals(base.host()) ||
                    !url.scheme().equals(base.scheme()) || url.port() != base.port()) {
                throw new IllegalArgumentException();
            }
            String type = headers.get("content-type");
            boolean read = method.equals("GET") || method.equals("HEAD");
            if (read && bytes != null) throw new IllegalArgumentException();
            RequestBody body = read ? null : oneShot(bytes == null ? new byte[0] : bytes, type);
            Request request = new Request.Builder().url(url).headers(headers).method(method, body).build();
            Transmission transmission = new Transmission();
            Call call = transport(pin, transmission).newCall(request);
            exchange.attach(call);
            try {
                return call.execute();
            } catch (IOException error) {
                // Try another address only before the request has begun.
                if (transmission.started) throw error;
            }
        }
        exchange.check();
        throw new IOException("desktop unreachable");
    }
}
