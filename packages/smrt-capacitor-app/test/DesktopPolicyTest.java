package com.happyvertical.smrt.capacitor.app;

public final class DesktopPolicyTest {
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void main(String[] args) {
        check(DesktopPolicy.isRequestPath("/api/mobile/auth/password/sign-in"), "auth route");
        check(DesktopPolicy.isRequestPath("/api/mobile/evidence?name=one%2Ftwo"), "query");
        for (String invalid : new String[] {
            "//api/mobile/evidence", "/api/mobile/pair", "/api/mobile/pair?x=1",
            "/api/mobile/../mcp", "/api/mobile/%2e%2e/mcp", "/api/mobile/abc#fragment",
            "/api/mobile/abc?x=\\", "/api/mobile/ABC", "/mcp", "https://other/api/mobile/evidence"
        }) {
            check(!DesktopPolicy.isRequestPath(invalid), invalid);
        }
        check(DesktopPolicy.isHeader("authorization"), "app bearer");
        check(!DesktopPolicy.isHeader("x-smrt-mobile-device"), "device credential only from storage");
        check(!DesktopPolicy.isHeader("cookie"), "no browser cookies");
        check(!DesktopPolicy.isHeader("host"), "no alternate routing");
        check(!DesktopPolicy.isMethod("CONNECT"), "no tunnel through desktop");
        String secret = "A".repeat(43);
        check(DesktopPolicy.isDeviceToken("smrt_bundled_phone_" + secret), "device-only token");
        check(!DesktopPolicy.isDeviceToken("smrt_phone_" + secret), "legacy owner token");
    }
}
