"""Exercise a built debug fixture on a dedicated, already booted iOS simulator."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import ssl
import subprocess
import tempfile
import time
from urllib.error import URLError
from urllib.parse import quote, urlencode
from urllib.request import urlopen


BUNDLE = "com.happyvertical.smrt.cloud-browser-fixture"
CLOUD = "https://localhost:28443"
FIXTURE = Path(__file__).resolve().parent


def eventually(message, test, seconds=25):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            value = test()
            if value:
                return value
        except (FileNotFoundError, URLError, ConnectionError):
            pass
        time.sleep(0.25)
    raise AssertionError(message)


class Fixture:
    def __init__(self, device, app, certificate, real_browser):
        self.device = device
        self.app = app
        self.real_browser = real_browser
        der = ssl.PEM_cert_to_DER_cert(certificate.read_text())
        self.pin = hashlib.sha256(der).hexdigest()
        self.context = ssl.create_default_context(cafile=str(certificate))

    def sim(self, operation, *arguments, env=None):
        process = subprocess.run(
            ["xcrun", "simctl", operation, self.device, *arguments],
            env=env,
            capture_output=True,
            check=False,
            text=True,
        )
        if process.returncode:
            raise RuntimeError(f"simctl {operation} failed with exit {process.returncode}")
        return process.stdout.strip()

    def launch(self, initial=None):
        env = dict(os.environ, SIMCTL_CHILD_FIXTURE_CERT_SHA256=self.pin)
        if self.real_browser:
            env["SIMCTL_CHILD_FIXTURE_REAL_BROWSER"] = "1"
        if initial is not None:
            env["SIMCTL_CHILD_FIXTURE_INITIAL_ACTIVITY"] = initial
        self.sim("launch", BUNDLE, env=env)

    def open(self, command, target=None):
        fields = {"kind": command}
        if target is not None:
            fields["target"] = target
        self.get("/command?" + urlencode(fields))

    def get(self, path, cookie=None):
        from urllib.request import Request

        headers = {} if cookie is None else {"Cookie": cookie}
        request = Request(CLOUD + path, headers=headers)
        with urlopen(request, context=self.context, timeout=2) as response:
            return response.read()

    def observations(self):
        return json.loads(self.get("/control"))

    def count(self):
        file = self.documents / "browserCount"
        return int(file.read_text()) if file.exists() else 0

    def status(self, name):
        return eventually(
            f"Shell did not reach {name}",
            lambda: (self.documents / "status").read_text() == name,
        )

    def start(self, expected):
        self.open("start")
        eventually("Native handoff did not request one browser open", lambda: self.count() == expected)
        self.status("awaitingReturn")
        return self.observations()["state"]

    def callback(self, record, path="/auth/callback", state=None, code=None):
        fields = {
            "state": record["state"] if state is None else state,
            "code": record["code"] if code is None else code,
        }
        return CLOUD + path + "?" + urlencode(fields)

    def deliver(self, url, accepted, alternate=False):
        name = "alternateReturn" if alternate else "return"
        result = self.documents / name
        result.unlink(missing_ok=True)
        self.open("alternate" if alternate else "return", url)
        expected = "true" if accepted else "false"
        eventually(f"Native activity did not return {expected}", lambda: result.read_text() == expected)

    def run(self):
        self.sim("install", str(self.app))
        self.documents = Path(self.sim("get_app_container", BUNDLE, "data")) / "Documents"
        self.launch()
        self.status("idle")
        eventually("Cloud home did not load", lambda: self.observations()["home_requests"] >= 1)
        time.sleep(2)
        assert self.observations()["state"] is None
        assert self.count() == 0
        print("Home script, popup, and subframe did not start a browser transaction", flush=True)

        warm = self.start(1)
        if self.real_browser:
            print("UIApplication.open accepted one exact HTTPS browser handoff", flush=True)
            return
        self.deliver(self.callback(warm), accepted=False, alternate=True)
        self.deliver(self.callback(warm, state="unrelated"), accepted=False)
        self.deliver(self.callback(warm, path="/auth/callback/other"), accepted=False)
        self.status("awaitingReturn")
        assert self.observations()["callbacks"] == []
        self.deliver(self.callback(warm), accepted=True)
        eventually("Missing accepted warm callback", lambda: self.observations()["callbacks"] == [True])
        self.status("idle")
        self.deliver(self.callback(warm), accepted=False)
        assert self.observations()["callbacks"] == [True]
        print("Warm NSUserActivity matched its shell and cookie; wrong shell, state, path, and duplicate stayed outside", flush=True)

        cold = self.start(2)
        self.sim("terminate", BUNDLE)
        (self.documents / "return").unlink(missing_ok=True)
        self.launch(initial=self.callback(cold))
        eventually("Missing accepted cold callback", lambda: self.observations()["callbacks"] == [True, True])
        self.status("idle")
        assert (self.documents / "return").read_text() == "true"
        self.deliver(self.callback(cold), accepted=False)
        assert self.observations()["callbacks"] == [True, True]
        print("Cold process recovered the original WK store and consumed the return once", flush=True)

        rejected = self.start(3)
        self.deliver(self.callback(rejected, code="wrong-fixture-code"), accepted=True)
        eventually("Fixture server did not reject the wrong code", lambda: self.observations()["callbacks"] == [True, True, False])
        self.status("restartRequired")
        print("A matching native return with a wrong code was refused by the fixture server", flush=True)

        cancelled = self.start(4)
        self.open("cancel")
        self.status("restartRequired")
        self.deliver(self.callback(cancelled), accepted=False)
        self.sim("terminate", BUNDLE)
        (self.documents / "return").unlink(missing_ok=True)
        self.launch(initial=self.callback(cancelled))
        self.status("restartRequired")
        eventually("Late cancellation return was admitted after relaunch",
                   lambda: (self.documents / "return").read_text() == "false")
        assert self.observations()["callbacks"] == [True, True, False]
        print("Cold return after persistent cancellation stayed outside the original WebView", flush=True)
        for case in ["wrong-endpoint", "duplicate-state", "html"]:
            self.get("/case?name=" + quote(case))
            previous = self.observations()["state"]
            self.open("start")
            eventually("Fixture received no kickoff", lambda: self.observations()["state"] != previous)
            self.status("restartRequired")
            assert self.count() == 4
        print("Cancellation, wrong IdP endpoint, duplicate state, and kickoff HTML never opened a browser", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("device")
    parser.add_argument("app", type=Path)
    parser.add_argument("--real-browser", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="smrt-ios-cloud-tls-") as directory:
        path = Path(directory)
        certificate, key = path / "certificate.pem", path / "key.pem"
        subprocess.run(
            [
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                "-keyout", str(key), "-out", str(certificate),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        server = subprocess.Popen(
            ["python3", str(FIXTURE / "server.py"), str(certificate), str(key)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            fixture = Fixture(args.device, args.app, certificate, args.real_browser)
            eventually("Loopback TLS fixture did not start", lambda: server.poll() is None and fixture.observations())
            fixture.run()
        finally:
            server.terminate()
            server.wait(timeout=5)


if __name__ == "__main__":
    main()
