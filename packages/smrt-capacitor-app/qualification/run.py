#!/usr/bin/env python3
"""Run only the synthetic qualification APK on an explicitly selected adb device."""

import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=pathlib.Path)
    parser.add_argument("run_id")
    parser.add_argument("--serial", required=True)
    parser.add_argument("--push-install", action="store_true", help="Use adb's non-streaming installation")
    cases = parser.add_mutually_exclusive_group()
    cases.add_argument("--mode", action="append", choices=["sqlite", "idb", "opfs-ahp"])
    cases.add_argument("--pressure-only", action="store_true", help="Run only the bounded SQLite full case")
    args = parser.parse_args()
    if not re.fullmatch(r"r[a-f0-9]{8,24}", args.run_id):
        parser.error("Expected the random run ID provided to build.sh")
    app = "com.happyvertical.smrt.qualification." + args.run_id
    component = f"{app}/com.happyvertical.smrt.qualification.MainActivity"
    workspace = args.workspace.resolve()

    def adb(*command, check=True, data=None, timeout=60):
        return subprocess.run(
            ["adb", "-s", args.serial, *command], input=data,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=check, timeout=timeout,
        )

    def get(*command):
        return adb(*command).stdout.decode().strip()

    renderer = get("shell", "dumpsys", "webviewupdate")
    model = get("shell", "getprop", "ro.product.model")
    android = get("shell", "getprop", "ro.build.version.release")
    print(json.dumps({"model": model, "android": android, "webview": next(
        line.strip() for line in renderer.splitlines() if "Current WebView package" in line
    )}), flush=True)

    installed = False

    def install(version, upgrade=False):
        nonlocal installed
        if upgrade != installed:
            raise RuntimeError("Unexpected install state")
        apk = workspace / f"qualification-{version}.apk"
        if not upgrade and adb("shell", "pm", "path", app, check=False).stdout.strip():
            raise RuntimeError("The qualification package already exists. Choose a new run ID.")
        flags = ["--no-streaming"] if args.push_install else []
        if upgrade:
            flags.append("-r")
        installed = True
        result = adb("install", *flags, str(apk), timeout=120).stdout.decode().strip()
        print(json.dumps({"install": version, "result": result}), flush=True)

    def uninstall():
        nonlocal installed
        if installed:
            if adb("shell", "pm", "path", app, check=False).stdout.strip():
                print(json.dumps({"uninstall": get("uninstall", app)}), flush=True)
            installed = False

    def pss(target):
        result = adb("shell", "dumpsys", "meminfo", target, check=False)
        match = re.search(r"(?:TOTAL PSS:\s*|^\s*TOTAL\s+)([0-9,]+)", result.stdout.decode(), re.MULTILINE)
        return int(match[1].replace(",", "")) if match else None

    def phase(mode, name, label, version, *, memory=False):
        adb("shell", "am", "force-stop", app)
        adb("shell", "run-as", app, "rm", "-f", "no_backup/report.json")
        # NEW_TASK | CLEAR_TASK applies to this test app's task.
        started = get(
            "shell", "am", "start", "-W", "-f", "0x10008000", "-n", component,
            "--es", "mode", mode, "--es", "phase", name,
        )
        if "Error:" in started:
            raise RuntimeError(started)
        for _ in range(180):
            file = adb("exec-out", "run-as", app, "cat", "no_backup/report.json", check=False)
            if file.returncode == 0 and file.stdout.startswith(b"{"):
                report = json.loads(file.stdout)
                if report.get("done") or report.get("error") or report.get("uncommitted"):
                    break
            time.sleep(0.25)
        else:
            raise RuntimeError(f"{mode}/{label} did not report. Activity start: {started}")
        report["case"] = label
        duration = re.search(r"TotalTime:\s*(\d+)", started)
        if duration:
            report["activityTotalMs"] = int(duration[1])
        if memory and "error" not in report:
            time.sleep(0.75)
            report["appPssKiB"] = pss(app)
            # Android's scoped processes dump can omit the isolated WebView service.
            services = get("shell", "dumpsys", "activity", "-p", app, "services")
            renderers = sorted(set(re.findall(r"app=ProcessRecord\{\w+ (\d+):[^\s}]*:sandboxed_process", services)))
            if len(renderers) == 1:
                report["rendererPssKiB"] = pss(renderers[0])
        print(json.dumps(report), flush=True)
        if "error" in report:
            raise RuntimeError(f"{mode}/{label}: {report['error']}")
        if report.get("version") != version or report.get("internet") is not False or report.get("mode") != mode:
            raise RuntimeError(f"Wrong test fixture: {report}")
        return report

    def pressure_check():
        pressure = phase("sqlite", "pressure", "bounded-sqlite-full", 2)["pressure"]
        if not pressure["sqliteFull"] or pressure["rows"] != 1 or pressure["bytes"] != 16:
            raise RuntimeError(f"SQLite full test did not preserve the committed row: {pressure}")

    if args.pressure_only:
        try:
            install(2)
            pressure_check()
        finally:
            uninstall()
        return

    for mode in args.mode or ("sqlite", "idb", "opfs-ahp"):
        try:
            install(1)
            seed = phase(mode, "seed", "fresh", 1, memory=True)
            for sample in range(1, 4):
                phase(mode, "verify", f"cold-{sample}", 1, memory=True)
            phase(mode, "interrupt", "uncommitted-at-force-stop", 1)
            phase(mode, "verify", "after-force-stop", 1)
            install(2, upgrade=True)
            phase(mode, "upgrade", "apk-upgrade", 2)
            backup = phase(mode, "backup", "export", 2)
            data = adb("exec-out", "run-as", app, "cat", "no_backup/backup").stdout
            if len(data) != backup["backupBytes"]:
                raise RuntimeError("Exported backup byte count did not match")
            (workspace / f"{mode}-fixture.backup").write_bytes(data)
            print(json.dumps({"mode": mode, "artifactSha256": hashlib.sha256(data).hexdigest()}), flush=True)
            uninstall()
            install(2)
            adb("shell", "-T", f"run-as {app} sh -c 'mkdir -p no_backup && cat > no_backup/backup'", data=data)
            restored = phase(mode, "restore", "reinstall-and-restore", 2)
            for key in ("rows", "tenantRows", "attachmentBytes", "sha256"):
                if restored[key] != seed[key]:
                    raise RuntimeError(f"Restored {key} did not match seed")
            phase(mode, "verify", "after-restore-force-stop", 2)
            if mode == "sqlite":
                pressure_check()
        finally:
            uninstall()


if __name__ == "__main__":
    main()
