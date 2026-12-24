# Local QA in runtime-composed Cookbook hosts

The account menu's **Local QA** item and F3 open the local QA controls. QA is
initially disabled. After the owner enables it, F9 or Bookmark saves one
server-timestamped marker. The issue and area selectors annotate visual and
interaction issues. The HUD shows the active build, report session ID, latest
marker ID and feedback. Refer to the session and marker IDs when describing an
issue to an engineer. Additional narrative can be shared separately by the owner.

The report lives under `qa/` within the runtime's private local data root, keyed
by the verified owner and tenant. At most 100 markers are retained. Disable stops
capture and retains the report for owner inspection across restarts. Enable
resumes the retained session. Reset replaces it with a new session, and Delete
removes the report and disables capture. The owner can inspect the retained
markers in the HUD and explicitly download a JSON report. Files are written
atomically with private permissions under the runtime's single-writer lease.

Only server time, random report session ID, sequential marker ID, build identity,
coarse page category and the selected issue/area are accepted. The build launcher
can set `SMRT_QA_REVISION` to a full lowercase 40-character commit SHA and
`SMRT_QA_VERSION` to a numeric `major.minor.patch` version. For a dirty developer
preview, provide the exact SHA-256 of its assembled overlay manifest in
`SMRT_QA_BUILD_FINGERPRINT` (64 lowercase hexadecimal characters) and the base
commit in `SMRT_QA_REVISION`. The HUD identifies the preview by fingerprint
and labels the commit as the base. Each marker records the active build. Other values are discarded before storage. The report accepts
no URLs, query parameters, arbitrary text, record IDs, request/response bodies,
logs, DOM content, or automatic screenshots. Screenshot capture and annotation
of personally reviewed, redacted pixels needs a future native desktop capture
and redaction surface. QA never uploads anything.

The local runtime verifies the session and actual owner identity, requires
`app.qa`, rejects layered/scoped sessions and bearer requests to the browser
API, and checks the immediate peer and host are loopback. Browser mutations
require the exact request origin. `GET /api/cookbook/qa` is the retained state;
`POST` with `action` `enable`, `disable`, `reset`, `delete`, `mark`, or `export`
uses the same service. A mark must name the active report session and controlled
view/issue/area. The existing `/mcp` exposes same-surface owner QA tools and an
explicitly scoped `app.qa` local token can use `qa_state` and `qa_export` only
while capture is enabled. Assistant/plugin delegation does not include QA.
Use the ordinary token issue/revocation path; there is no new listener.

## Validation

From the workspace root:

```sh
pnpm --dir packages/template-sveltekit exec vitest run __tests__/qa.test.ts
pnpm --dir packages/template-sveltekit typecheck
```

| Behavior | Test |
|---|---|
| Default off; explicit enable; timestamped marker and structured note; arbitrary URL/secret rejection before file write | private storage test |
| Tenant separation, private file mode, retained report on service reconstruction, explicit export, disable, reset, delete | private storage test |
| 100-marker bound | retention limit test |
| Foreign/absent session or permission, bearer browser route, remote peer, foreign origin, deployed profile | QA authorization test |
| Explicit scoped MCP access, denied absent/foreign grant, disabled token access, owner session controls | QA authorization test |
| Native application UI: menu -> QA -> Enable -> F9 -> marker -> Disable -> export / delete | desktop QA scenario |
