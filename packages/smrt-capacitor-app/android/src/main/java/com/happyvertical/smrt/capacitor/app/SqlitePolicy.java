package com.happyvertical.smrt.capacitor.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** The plugin accepts trusted, individual SQLite statements from the bundled app. */
final class SqlitePolicy {
    private static final Pattern PROFILE_ID = Pattern.compile("[a-z0-9][a-z0-9_-]{0,63}");
    private static final Pattern TOKEN = Pattern.compile(
        "--[^\r\n]*|/\\*(?s:.*?)\\*/|[\\s\\uFEFF]+|'(?:''|[^']++)*+'|\"(?:\"\"|[^\"]++)*+\""
        + "|`(?:``|[^`]++)*+`|\\[[^\\]]*\\]|[a-zA-Z_][a-zA-Z_0-9$]*|\\?[0-9]*|\\$[0-9]+|(?s:.)");
    private static final List<String> WRITES = Arrays.asList("INSERT", "UPDATE", "DELETE", "REPLACE");
    private static final List<String> INSPECTION = Arrays.asList(
        "COLLATION_LIST", "DATABASE_LIST", "FOREIGN_KEY_CHECK", "FOREIGN_KEY_LIST",
        "INDEX_INFO", "INDEX_LIST", "INDEX_XINFO", "INTEGRITY_CHECK", "QUICK_CHECK",
        "TABLE_INFO", "TABLE_LIST", "TABLE_XINFO");
    private static final List<String> READ_ONLY_SETTINGS = Arrays.asList(
        "APPLICATION_ID", "FOREIGN_KEYS", "JOURNAL_MODE", "SCHEMA_VERSION", "SYNCHRONOUS");
    private static final List<String> SCHEMA = Arrays.asList("CREATE", "ALTER", "DROP", "REINDEX", "ANALYZE");
    enum Kind { ROWS, WRITE, RETURNING, SCHEMA }

    static boolean isValidProfileId(String id) {
        return id != null && PROFILE_ID.matcher(id).matches();
    }

    record Statement(String sql, Kind kind) {}

    static Statement inspect(String sql, int bindings) {
        if (sql == null || sql.indexOf(0) >= 0) throw invalidSql();
        List<String> tokens = new ArrayList<>();
        var matcher = TOKEN.matcher(sql);
        int slots = 0;
        StringBuilder rewritten = new StringBuilder(sql);
        while (matcher.find()) {
            String token = matcher.group();
            if (token.startsWith("--") || token.startsWith("/*")
                || token.trim().isEmpty() || token.charAt(0) == '\uFEFF') continue;
            char first = token.charAt(0);
            if (first == '$') {
                if (token.length() == 1) throw invalidSql();
                rewritten.setCharAt(matcher.start(), '?');
            }
            if (first == ':' || first == '@') throw invalidSql();
            if (first == '?' || first == '$') {
                slots = token.length() == 1 ? slots + 1
                    : Math.max(slots, Integer.parseInt(token.substring(1)));
            }
            tokens.add(token.toUpperCase(Locale.ROOT));
        }
        if (tokens.isEmpty() || slots != bindings) throw invalidSql();
        return new Statement(rewritten.toString(), classify(tokens));
    }

    private static Kind classify(List<String> tokens) {
        String command = tokens.get(0);
        if (tokens.get(tokens.size() - 1).equals(";")) tokens.remove(tokens.size() - 1);
        if (tokens.isEmpty()) throw invalidSql();
        boolean trigger = command.equals("CREATE") && tokens.size() > 1 && tokens.get(1).equals("TRIGGER");
        for (int i = 0; i < tokens.size(); i++) {
            if (!tokens.get(i).equals(";")) continue;
            // A trigger body contains statement delimiters and ends at the first "; END".
            if (!trigger || i + 1 == tokens.size()
                || (tokens.get(i + 1).equals("END") && i + 2 != tokens.size())) {
                throw invalidSql();
            }
        }
        if (command.equals("EXPLAIN") || command.equals("SELECT") || command.equals("VALUES")) return Kind.ROWS;
        if (command.equals("WITH")) {
            int depth = 0;
            for (String token : tokens) {
                if (token.equals("(")) depth++;
                if (token.equals(")")) depth--;
                if (depth == 0 && WRITES.contains(token)) return writeKind(tokens);
                if (depth == 0 && (token.equals("SELECT") || token.equals("VALUES"))) return Kind.ROWS;
            }
        }
        if (WRITES.contains(command)) return writeKind(tokens);
        if (command.equals("PRAGMA") && tokens.size() > 1) {
            String pragma = tokens.get(1);
            if (pragma.equals("USER_VERSION") || pragma.equals("DEFER_FOREIGN_KEYS")) {
                return tokens.size() == 2 ? Kind.ROWS : Kind.SCHEMA;
            }
            if ((INSPECTION.contains(pragma) && !tokens.contains("="))
                || (READ_ONLY_SETTINGS.contains(pragma) && tokens.size() == 2)) return Kind.ROWS;
        }
        if (command.equals("CREATE") && tokens.size() > 1
            && (tokens.get(1).equals("TEMP") || tokens.get(1).equals("TEMPORARY")
                || tokens.get(1).equals("VIRTUAL"))) throw invalidSql();
        if (SCHEMA.contains(command)) return Kind.SCHEMA;
        // Transaction control, attachment of other files and database copies are bridge-owned.
        throw invalidSql();
    }

    private static Kind writeKind(List<String> tokens) {
        return tokens.contains("RETURNING") ? Kind.RETURNING : Kind.WRITE;
    }

    private static IllegalArgumentException invalidSql() {
        return new IllegalArgumentException("Expected one supported SQLite statement with positional bindings.");
    }

    private SqlitePolicy() {}
}
