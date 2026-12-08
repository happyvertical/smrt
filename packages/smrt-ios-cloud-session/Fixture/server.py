"""Loopback transport fixture. No account, identity, or authenticated session is created."""

import argparse
import json
import secrets
import ssl
import threading
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit


CLOUD = "https://localhost:28443"
IDP = "https://localhost:29443"
CALLBACK = CLOUD + "/auth/callback"


class Observations:
    lock = threading.Lock()
    current = None
    callbacks = []
    next_case = "normal"
    home_requests = 0
    commands = []


class Endpoint(BaseHTTPRequestHandler):
    def log_message(self, _message, *_args):
        # Request targets can include temporary state or callback proofs.
        return

    def respond(self, status, payload, content_type="text/html", **headers):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", content_type)
        for key, value in headers.items():
            self.send_header(key.replace("_", "-"), value)
        self.end_headers()
        self.wfile.write(payload.encode())

    def do_GET(self):
        request = urlsplit(self.path)
        if self.server.server_port == 29443:
            self.respond(200, "<p>Fixture provider. Return is injected by the test runner.</p>")
        elif request.path == "/":
            with Observations.lock:
                Observations.home_requests += 1
            self.respond(
                200,
                "<h1>Cloud fixture</h1><a href='/auth/start'>Web-originated kickoff</a>"
                "<iframe src='/auth/start'></iframe>"
                "<script>window.open('/auth/start'); document.querySelector('a').click()</script>",
            )
        elif request.path == "/auth/start":
            self.start()
        elif request.path == "/auth/callback":
            self.callback(parse_qs(request.query))
        elif request.path == "/control":
            with Observations.lock:
                payload = {
                    "state": Observations.current,
                    "callbacks": list(Observations.callbacks),
                    "home_requests": Observations.home_requests,
                }
                self.respond(200, json.dumps(payload), "application/json")
        elif request.path == "/command":
            fields = parse_qs(request.query)
            with Observations.lock:
                Observations.commands.append({key: values[0] for key, values in fields.items()})
            self.respond(200, "ready")
        elif request.path == "/next-command":
            with Observations.lock:
                command = Observations.commands.pop(0) if Observations.commands else {}
            self.respond(200, json.dumps(command), "application/json")
        elif request.path == "/case":
            mode = parse_qs(request.query).get("name", ["normal"])[0]
            with Observations.lock:
                Observations.next_case = mode
            self.respond(200, "ready")
        else:
            self.respond(404, "Unknown fixture route")

    def start(self):
        state = secrets.token_urlsafe(24)
        code = secrets.token_urlsafe(24)
        proof = secrets.token_urlsafe(24)
        with Observations.lock:
            Observations.current = {"state": state, "code": code, "proof": proof, "used": False}
            mode = Observations.next_case
            Observations.next_case = "normal"
        expected = IDP + "/authorize"
        query = urlencode({"state": state, "redirect_uri": CALLBACK})
        if mode == "wrong-endpoint":
            expected = IDP + "/foreign"
        elif mode == "duplicate-state":
            query += "&state=ambiguous"
        elif mode == "html":
            self.respond(200, f"<meta http-equiv='refresh' content='0; url={expected}?{query}'>")
            return

        self.respond(
            303,
            "",
            Location=f"{expected}?{query}",
            Set_Cookie=f"fixture_proof={proof}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=300",
        )

    def callback(self, query):
        cookies = SimpleCookie(self.headers.get("Cookie", ""))
        cookie = cookies.get("fixture_proof")
        with Observations.lock:
            current = Observations.current or {}
            accepted = (
                query.get("state") == [current.get("state")]
                and query.get("code") == [current.get("code")]
                and cookie is not None and cookie.value == current.get("proof")
                and not current.get("used")
            )
            if accepted:
                current["used"] = True
            Observations.callbacks.append(accepted)
        self.respond(200 if accepted else 401, "Cookie continuity proved" if accepted else "Return refused")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("certificate")
    parser.add_argument("key")
    arguments = parser.parse_args()
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(arguments.certificate, arguments.key)

    def listen(port):
        server = ThreadingHTTPServer(("127.0.0.1", port), Endpoint)
        server.socket = context.wrap_socket(server.socket, server_side=True)
        return server

    cloud = listen(28443)
    provider = listen(29443)
    threading.Thread(target=provider.serve_forever, daemon=True).start()
    cloud.serve_forever()


if __name__ == "__main__":
    main()
