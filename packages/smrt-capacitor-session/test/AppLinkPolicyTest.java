package com.happyvertical.smrt.capacitor.session;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Plain-Java test (no JUnit, no Android): run by scripts/validate-plugin.mjs --test. */
public final class AppLinkPolicyTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    public static void main(String[] args) {
        String server = "https://hearthed.org";
        List<String> links = Arrays.asList("/sign-in/email/complete", "/invite/accept/");
        String link = "https://hearthed.org/sign-in/email/complete#proof=abc.def";

        check(link.equals(AppLinkPolicy.accept(link, server, links)), "an allowed link loads unchanged, fragment kept");
        check(AppLinkPolicy.accept(link, server, null) == null, "no opt-in: nothing loads");
        check(AppLinkPolicy.accept(link, server, Collections.emptyList()) == null, "empty list: nothing loads");
        check(AppLinkPolicy.accept("https://hearthed.org/invite/accept?x=1#t=2", server, links) != null, "a trailing slash on a prefix is ignored; query kept");
        check(AppLinkPolicy.accept("https://hearthed.org/invite/accept/abc", server, links) != null, "a path under a prefix loads");
        check(AppLinkPolicy.accept("https://hearthed.org/sign-in/email/completed", server, links) == null, "a prefix matches at a segment boundary only");
        check(AppLinkPolicy.accept("https://hearthed.org/download/android", server, links) == null, "an unlisted path is refused");
        check(AppLinkPolicy.accept("https://hearthed.org/", server, links) == null, "the root is refused unless listed");
        check(AppLinkPolicy.accept("https://evil.test/sign-in/email/complete#proof=x", server, links) == null, "another host is refused");
        check(AppLinkPolicy.accept("https://hearthed.org.evil.test/sign-in/email/complete", server, links) == null, "a look-alike host is refused");
        check(AppLinkPolicy.accept("http://hearthed.org/sign-in/email/complete", server, links) == null, "another scheme is refused");
        check(AppLinkPolicy.accept("https://hearthed.org:8443/sign-in/email/complete", server, links) == null, "another port is refused");
        check(AppLinkPolicy.accept("https://HEARTHED.org:443/sign-in/email/complete", server, links) != null, "host case and the default port do not matter");
        check(AppLinkPolicy.accept("https://user@hearthed.org/sign-in/email/complete", server, links) == null, "user info is refused");
        check(AppLinkPolicy.accept("javascript:alert(1)", server, links) == null, "a non-http link is refused");
        check(AppLinkPolicy.accept("intent://hearthed.org/sign-in/email/complete", server, links) == null, "an intent: link is refused");
        check(AppLinkPolicy.accept("https://hearthed.org/sign-in/email/complete/../../download", server, links) == null, "a traversal is refused");
        check(AppLinkPolicy.accept("https://hearthed.org/sign-in/email/complete/./x", server, links) == null, "a dot segment is refused");
        check(AppLinkPolicy.accept("https://hearthed.org/sign-in/email/complete/%2e%2e/x", server, links) == null, "an encoded dot is refused");
        check(AppLinkPolicy.accept("https://hearthed.org/sign-in/email/complete%2f..%2fx", server, links) == null, "an encoded slash is refused");
        check(AppLinkPolicy.accept("not a url", server, links) == null && AppLinkPolicy.accept(null, server, links) == null, "garbage is refused");
        check(AppLinkPolicy.accept(link, null, links) == null, "no server.url: nothing loads");
        check(AppLinkPolicy.accept("http://localhost:5173/sign-in/email/complete#proof=x", "http://localhost:5173", links) != null, "a local http server.url works the same way");
        check(AppLinkPolicy.accept(link, server, Arrays.asList("sign-in", "/a?b", null)) == null, "unusable prefixes are skipped");
        List<String> root = Collections.singletonList("/");
        check(AppLinkPolicy.accept("https://hearthed.org#proof=abc", server, root) != null, "a root link with an empty path is the root path");
        check(AppLinkPolicy.accept("https://hearthed.org/#proof=abc", server, root) != null, "a root link with a slash is the root path");
        check(AppLinkPolicy.accept("https://hearthed.org/a/../b", server, root) == null, "a traversal is refused under a root prefix too");
        testExactLinks();
        System.out.println("AppLinkPolicyTest: ok");
    }

    private static void testExactLinks() {
        String server = "https://work.example/";
        String callback = "/auth/mobile/callback";
        String link = "https://WORK.example:443" + callback + "?state=a%2Fb&return=%23%2E#proof=x%2F%2e";
        List<String> exact = Collections.singletonList(callback);

        check(link.equals(AppLinkPolicy.accept(link, server, null, exact)), "an exact callback preserves the original URL");
        for (String path : Arrays.asList(callback + "/", callback + "/child", callback + "-old", "/Auth/mobile/callback",
                "/auth//mobile/callback", "/auth/mobile/./callback", "/auth/mobile/x/../callback",
                "/auth/mobile/%63allback", "/auth/mobile/callback%2fchild", "/auth/mobile/%2e%2e/callback",
                "/auth/mobile/callback%5cchild", "/auth/mobile/callback%252fchild")) {
            check(AppLinkPolicy.accept("https://work.example" + path, server, null, exact) == null,
                    "a different or noncanonical raw path is refused: " + path);
        }
        for (String origin : Arrays.asList("http://work.example", "https://work.example:8443", "https://work.example:",
                "https://work.example.attacker.test", "https://user@work.example", "https://@work.example",
                "intent://work.example", "https://work.example:65536")) {
            check(AppLinkPolicy.accept(origin + callback, server, null, exact) == null,
                    "a different or malformed origin is refused: " + origin);
        }
        for (String badServer : Arrays.asList(null, "", "/auth", "https://user@work.example", "https://work.example:")) {
            check(AppLinkPolicy.accept(link, badServer, null, exact) == null, "invalid exact server configuration is refused");
        }
        check(AppLinkPolicy.accept("https://work.example:65536" + callback, "https://work.example:65536", null, exact) == null,
                "an out-of-range configured port does not authorize a link");
        check(AppLinkPolicy.accept(link + " ", server, null, exact) == null, "a malformed exact URL is refused");
        check(AppLinkPolicy.accept("https://work.example" + callback + "?proof=%bogus", server, null, exact) == null,
                "malformed URL escapes are refused");
        check(AppLinkPolicy.accept(link, server, null, Collections.emptyList()) == null, "empty exact list is a no-op");
        check(AppLinkPolicy.accept(link, server, null, Arrays.asList(null, "", callback.substring(1), " " + callback,
                callback + " ", callback + "?state=x", callback + "#fragment", "https://work.example" + callback,
                "/auth/mobile/%63allback", "/auth/mobile/callback/..")) == null, "unusable exact entries are skipped");
        check(AppLinkPolicy.accept("https://work.example/auth/mobile/%63allback", server, null,
                Collections.singletonList("/auth/mobile/%63allback")) == null, "encoded entries cannot authorize encoded paths");
        check(AppLinkPolicy.accept("https://work.example/auth/café", server, null,
                Collections.singletonList("/auth/café")) == null, "a Unicode path requiring encoding is refused");
        check(AppLinkPolicy.accept("https://work.example" + callback + "/..", server, null,
                Collections.singletonList(callback + "/..")) == null, "traversal entries cannot authorize traversal paths");
        check(AppLinkPolicy.accept("https://work.example" + callback + "/", server, null,
                Collections.singletonList(callback + "/")) != null, "an explicitly listed trailing slash is literal");
        check(AppLinkPolicy.accept("https://work.example/?state=x", server, null, Collections.singletonList("/")) != null,
                "an explicitly listed root matches a slash");
        check(AppLinkPolicy.accept("https://work.example?state=x", server, null, Collections.singletonList("/")) == null,
                "an empty raw path does not match a listed slash");
        check(AppLinkPolicy.accept("https://work.example/path", server, null, Collections.singletonList("/")) == null,
                "exact root does not allow descendants");
        check(AppLinkPolicy.accept("http://localhost:5173" + callback, "http://localhost:5173", null, exact) != null,
                "a local server's configured scheme and non-default port are supported");
        List<String> legacy = Collections.singletonList("/sign-in/");
        check(link.equals(AppLinkPolicy.accept(link, server, legacy, exact)), "exact links add to legacy links");
        check(AppLinkPolicy.accept("https://work.example/sign-in/email/abc", server, legacy, exact) != null,
                "legacy prefixes still authorize descendants");
    }
}
