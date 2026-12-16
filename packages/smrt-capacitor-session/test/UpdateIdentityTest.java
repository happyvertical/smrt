package com.happyvertical.smrt.capacitor.session;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/** Plain-Java test (no JUnit, no Android): run by scripts/validate-plugin.mjs --test. */
public final class UpdateIdentityTest {

    private static void check(boolean ok, String what) {
        if (!ok) {
            throw new AssertionError(what);
        }
    }

    private static Set<String> certs(String... values) {
        Set<String> set = new HashSet<>();
        Collections.addAll(set, values);
        return set;
    }

    public static void main(String[] args) {
        Set<String> a = certs("aa");
        check(UpdateIdentity.problem("org.app", "org.app", 7, 7, 6, a, certs("aa")) == null, "same app, newer, same certs");
        check(UpdateIdentity.problem("org.app", "org.other", 7, 7, 6, a, a) != null, "other package");
        check(UpdateIdentity.problem("org.app", null, 7, 7, 6, a, a) != null, "unreadable archive");
        check(UpdateIdentity.problem("org.app", "org.app", 8, 7, 6, a, a) != null, "version differs from build");
        check(UpdateIdentity.problem("org.app", "org.app", 6, 6, 6, a, a) != null, "same version");
        check(UpdateIdentity.problem("org.app", "org.app", 5, 5, 6, a, a) != null, "downgrade");
        check(UpdateIdentity.problem("org.app", "org.app", 7, 7, 6, certs("bb"), a) != null, "other signer");
        check(UpdateIdentity.problem("org.app", "org.app", 7, 7, 6, certs("aa", "bb"), a) != null, "extra signer");
        check(UpdateIdentity.problem("org.app", "org.app", 7, 7, 6, certs(), certs()) != null, "no certs");
        check(UpdateIdentity.problem("org.app", "org.app", 7, 7, 6, null, a) != null, "null certs");
        System.out.println("UpdateIdentityTest: ok");
    }
}
