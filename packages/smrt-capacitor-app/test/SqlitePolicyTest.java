package com.happyvertical.smrt.capacitor.app;

import static com.happyvertical.smrt.capacitor.app.SqlitePolicy.Kind.*;

public class SqlitePolicyTest {
    public static void main(String[] args) {
        for (String id : new String[] {"owner", "profile-1_a", "b".repeat(64)}) {
            check(SqlitePolicy.isValidProfileId(id), "profile id accepted");
        }
        for (String id : new String[] {null, "", "../data", "a/b", "a\\b", "a\n", ".", "UPPER", "a".repeat(65)}) {
            check(!SqlitePolicy.isValidProfileId(id), "unsafe profile id rejected");
        }
        check(SqlitePolicy.inspect("PRAGMA foreign_key_check", 0).kind() == ROWS, "foreign key check");
        check(SqlitePolicy.inspect("PRAGMA user_version=1", 0).kind() == SCHEMA, "schema version migration");
        check(SqlitePolicy.inspect("CREATE TRIGGER t AFTER INSERT ON a BEGIN INSERT INTO b VALUES (NEW.id); END;", 0)
            .kind() == SCHEMA, "complete trigger accepted");
        check(SqlitePolicy.inspect("/* update */ WITH item AS (SELECT ?) UPDATE a SET v = (SELECT * FROM item)", 1)
            .kind() == WRITE, "CTE write");
        check(SqlitePolicy.inspect("--comment\nINSERT INTO a VALUES (?) RETURNING id", 1)
            .kind() == RETURNING, "returning write");
        check(SqlitePolicy.inspect("SELECT '; $1 ?', \"$1\", `q?`, [x?], $2, $1; -- $3;", 2)
            .sql().equals("SELECT '; $1 ?', \"$1\", `q?`, [x?], ?2, ?1; -- $3;"), "numbered bind rewrite");
        check(SqlitePolicy.inspect("SELECT col$1, $1", 1).sql().equals("SELECT col$1, ?1"),
            "numbered bind marker inside identifier preserved");
        check(SqlitePolicy.inspect("SELECT '" + "a".repeat(100_000) + "'", 0).kind() == ROWS, "large literal");
        for (String sql : new String[] {
            "BEGIN IMMEDIATE", "/*c*/ COMMIT", "ROLLBACK", "SAVEPOINT t", "RELEASE t",
            "ATTACH DATABASE '/tmp/another.db' AS another", "DETACH another", "VACUUM INTO 'x'",
            "SELECT * FROM a; DROP TABLE a", "CREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 1; END; DROP TABLE a",
            "PRAGMA application_id(123)", "PRAGMA journal_mode=OFF", "PRAGMA writable_schema=ON", "PRAGMA foreign_keys(0)",
            "CREATE TEMP TABLE a (id TEXT)", "SELECT :named", "SELECT ?",
        }) {
            try {
                SqlitePolicy.inspect(sql, 0);
                throw new AssertionError("Refused SQL was allowed: " + sql);
            } catch (IllegalArgumentException expected) {
                // Expected.
            }
        }
        System.out.println("SqlitePolicyTest passed");
    }

    private static void check(boolean result, String description) {
        if (!result) throw new AssertionError(description);
    }
}
