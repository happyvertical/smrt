// Adapted from happyvertical/smrt#6667 by Will Griffin (d7dda245ab).
package com.happyvertical.smrt.androidhost;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Small JSON reader and writer for the upload queue (#6664). The queue's engine
 * and store use it instead of {@code org.json} so they run, and are tested, as
 * plain Java with no Android classes.
 *
 * Values are {@code Map<String, Object>}, {@code List<Object>}, {@code String},
 * {@code Long}, {@code Double}, {@code Boolean} or {@code null}.
 */
final class UploadJson {

    /** Refuses input nested deeper than this, so a hostile answer cannot exhaust the stack. */
    static final int MAX_DEPTH = 32;

    private final String text;
    private int at;

    private UploadJson(String text) {
        this.text = text;
    }

    /** Parse a JSON document. Throws {@link IllegalArgumentException} when it is not valid JSON. */
    static Object parse(String text) {
        if (text == null) {
            throw new IllegalArgumentException("No JSON.");
        }
        UploadJson reader = new UploadJson(text);
        reader.skipSpace();
        Object value = reader.readValue(0);
        reader.skipSpace();
        if (reader.at != text.length()) {
            throw reader.bad("Unexpected text after JSON");
        }
        return value;
    }

    /** Parse a JSON object; anything else is an error. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> parseObject(String text) {
        Object value = parse(text);
        if (!(value instanceof Map)) {
            throw new IllegalArgumentException("Expected a JSON object.");
        }
        return (Map<String, Object>) value;
    }

    static String write(Object value) {
        StringBuilder out = new StringBuilder();
        write(out, value);
        return out.toString();
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> object(Object value) {
        return value instanceof Map ? (Map<String, Object>) value : null;
    }

    @SuppressWarnings("unchecked")
    static List<Object> list(Object value) {
        return value instanceof List ? (List<Object>) value : null;
    }

    static String string(Object value) {
        return value instanceof String ? (String) value : null;
    }

    /** A whole number, or {@code fallback} when the value is not one. */
    static long whole(Object value, long fallback) {
        if (value instanceof Long) {
            return (Long) value;
        }
        if (value instanceof Double) {
            double number = (Double) value;
            if (number == Math.rint(number) && Math.abs(number) < 9.0e15) {
                return (long) number;
            }
        }
        return fallback;
    }

    private IllegalArgumentException bad(String what) {
        return new IllegalArgumentException(what + " at " + at + ".");
    }

    private void skipSpace() {
        while (at < text.length()) {
            char c = text.charAt(at);
            if (c != ' ' && c != '\n' && c != '\r' && c != '\t') {
                return;
            }
            at++;
        }
    }

    private Object readValue(int depth) {
        if (depth > MAX_DEPTH) {
            throw bad("JSON nested too deeply");
        }
        if (at >= text.length()) {
            throw bad("Unexpected end of JSON");
        }
        char c = text.charAt(at);
        if (c == '{') {
            return readObject(depth);
        }
        if (c == '[') {
            return readList(depth);
        }
        if (c == '"') {
            return readString();
        }
        if (text.startsWith("true", at)) {
            at += 4;
            return Boolean.TRUE;
        }
        if (text.startsWith("false", at)) {
            at += 5;
            return Boolean.FALSE;
        }
        if (text.startsWith("null", at)) {
            at += 4;
            return null;
        }
        return readNumber();
    }

    private Map<String, Object> readObject(int depth) {
        Map<String, Object> out = new LinkedHashMap<>();
        at++;
        skipSpace();
        if (at < text.length() && text.charAt(at) == '}') {
            at++;
            return out;
        }
        while (true) {
            skipSpace();
            if (at >= text.length() || text.charAt(at) != '"') {
                throw bad("Expected a key");
            }
            String key = readString();
            skipSpace();
            if (at >= text.length() || text.charAt(at) != ':') {
                throw bad("Expected ':'");
            }
            at++;
            skipSpace();
            out.put(key, readValue(depth + 1));
            skipSpace();
            if (at >= text.length()) {
                throw bad("Unexpected end of JSON");
            }
            char c = text.charAt(at++);
            if (c == '}') {
                return out;
            }
            if (c != ',') {
                throw bad("Expected ',' or '}'");
            }
        }
    }

    private List<Object> readList(int depth) {
        List<Object> out = new ArrayList<>();
        at++;
        skipSpace();
        if (at < text.length() && text.charAt(at) == ']') {
            at++;
            return out;
        }
        while (true) {
            skipSpace();
            out.add(readValue(depth + 1));
            skipSpace();
            if (at >= text.length()) {
                throw bad("Unexpected end of JSON");
            }
            char c = text.charAt(at++);
            if (c == ']') {
                return out;
            }
            if (c != ',') {
                throw bad("Expected ',' or ']'");
            }
        }
    }

    private String readString() {
        StringBuilder out = new StringBuilder();
        at++;
        while (true) {
            if (at >= text.length()) {
                throw bad("Unterminated string");
            }
            char c = text.charAt(at++);
            if (c == '"') {
                return out.toString();
            }
            if (c != '\\') {
                if (c < 0x20) {
                    throw bad("Control character in string");
                }
                out.append(c);
                continue;
            }
            if (at >= text.length()) {
                throw bad("Unterminated escape");
            }
            char e = text.charAt(at++);
            switch (e) {
                case '"': out.append('"'); break;
                case '\\': out.append('\\'); break;
                case '/': out.append('/'); break;
                case 'b': out.append('\b'); break;
                case 'f': out.append('\f'); break;
                case 'n': out.append('\n'); break;
                case 'r': out.append('\r'); break;
                case 't': out.append('\t'); break;
                case 'u':
                    if (at + 4 > text.length()) {
                        throw bad("Short unicode escape");
                    }
                    try {
                        out.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
                    } catch (NumberFormatException ex) {
                        throw bad("Bad unicode escape");
                    }
                    at += 4;
                    break;
                default:
                    throw bad("Unknown escape");
            }
        }
    }

    private Object readNumber() {
        int start = at;
        boolean fraction = false;
        while (at < text.length()) {
            char c = text.charAt(at);
            if (c == '.' || c == 'e' || c == 'E') {
                fraction = true;
            } else if (!(c == '-' || c == '+' || (c >= '0' && c <= '9'))) {
                break;
            }
            at++;
        }
        String raw = text.substring(start, at);
        if (raw.isEmpty()) {
            throw bad("Unexpected character");
        }
        try {
            if (!fraction) {
                return Long.parseLong(raw);
            }
            return Double.parseDouble(raw);
        } catch (NumberFormatException e) {
            try {
                return Double.parseDouble(raw);
            } catch (NumberFormatException again) {
                throw bad("Bad number");
            }
        }
    }

    private static void write(StringBuilder out, Object value) {
        if (value == null) {
            out.append("null");
        } else if (value instanceof String) {
            writeString(out, (String) value);
        } else if (value instanceof Boolean || value instanceof Long || value instanceof Integer) {
            out.append(value);
        } else if (value instanceof Number) {
            double number = ((Number) value).doubleValue();
            if (Double.isNaN(number) || Double.isInfinite(number)) {
                out.append("null");
            } else {
                out.append(number);
            }
        } else if (value instanceof Map) {
            out.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                if (!first) {
                    out.append(',');
                }
                first = false;
                writeString(out, String.valueOf(entry.getKey()));
                out.append(':');
                write(out, entry.getValue());
            }
            out.append('}');
        } else if (value instanceof Iterable) {
            out.append('[');
            boolean first = true;
            for (Object item : (Iterable<?>) value) {
                if (!first) {
                    out.append(',');
                }
                first = false;
                write(out, item);
            }
            out.append(']');
        } else {
            writeString(out, String.valueOf(value));
        }
    }

    private static void writeString(StringBuilder out, String value) {
        out.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        out.append(String.format("\\u%04x", (int) c));
                    } else {
                        out.append(c);
                    }
            }
        }
        out.append('"');
    }
}
