"""Drive only the temporary iPhone Duo simulator created by test-navigation.sh."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time

# XCUIHinge reports unsupported on the headless iOS 27.2 Duo runtime.
# Pin duoctl v0.2.1 (MIT) and verify its simulator helper before compiling.
SOURCE = "https://raw.githubusercontent.com/skarol/duoctl/c6ff3e961a9858fb061907448e702d7d1617dc4a/skills/duoctl/scripts/duoctl-helper.m"
SHA256 = "be2c6dc803d8488d338fdc8e7930b8a2dfe0d8e25685139b5069a4ca7c1bd6c9"


def build(helper):
    source = helper.with_suffix(".m")
    subprocess.run(["curl", "-fsSL", "--retry", "3", "--max-time", "60", SOURCE, "-o", source], check=True)
    if hashlib.sha256(source.read_bytes()).hexdigest() != SHA256:
        sys.exit("Unexpected duoctl helper checksum")
    subprocess.run(["xcrun", "-sdk", "iphonesimulator", "clang", "-fobjc-arc", "-O2",
                    "-arch", "arm64", "-mios-simulator-version-min=17.0", "-framework", "Foundation",
                    "-framework", "IOKit", "-framework", "CoreMotion", source, "-o", helper], check=True)
    subprocess.run(["codesign", "-f", "-s", "-", helper], check=True)


def verify(udid, cover, rotation):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        # On cold boot and during a handover devicectl can omit "active"
        # entirely. An incomplete display record never confirms a posture.
        try:
            info = subprocess.check_output(["xcrun", "devicectl", "device", "info", "displays",
                                            "-d", udid, "--json-output", "-"], stderr=subprocess.DEVNULL, timeout=10)
            displays = json.loads(info).get("result", {}).get("displays", [])
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, json.JSONDecodeError):
            displays = []
        for display in displays:
            if ((display.get("name") or "").startswith("LCD") and display.get("active") is True
                    and display.get("primary") is cover and display.get("currentOrientation") == rotation):
                print(f"Verified {udid}: {display['name']} {rotation}", flush=True)
                return
        time.sleep(0.5)
    sys.exit(f"Timed out waiting for cover={cover} and {rotation} on {udid}")


def rotate_on_request(udid, command):
    # The inner panel is mounted a quarter turn from the cover. Receive only
    # these two fixed requests from the test runner. Never read shell commands.
    current = None
    for pose, device, rotation in [("portrait", "landscape-left", "rot0"), ("landscape", "portrait", "rot90")]:
        while True:
            time.sleep(2)
            result = subprocess.run(["xcrun", "simctl", "get_app_container", udid,
                                     "dev.vertex.HarnessUITests.xctrunner", "data"],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            if result.returncode or not result.stdout.strip():
                continue
            container = Path(result.stdout.strip())
            if current != container:
                # The simulator can restore its defaults during the first build.
                subprocess.run(["xcrun", "simctl", "spawn", udid, "defaults", "write",
                                "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true"], check=True)
                current = container
            request = container / "tmp" / f"vertex-{pose}"
            if request.is_file():
                break
        subprocess.run([*command, "orientation", device], check=True)
        verify(udid, False, rotation)
        request.unlink()


if __name__ == "__main__":
    action, udid, out = sys.argv[1:]
    helper = Path(out).resolve() / "duoctl-helper"
    command = ["xcrun", "simctl", "spawn", udid, str(helper)]
    if action == "watch":
        rotate_on_request(udid, command)
    elif action in ("book", "folded"):
        build(helper)
        if action == "book":
            subprocess.run([*command, "hinge-sweep", "0", "180", "0.5"], check=True)
            verify(udid, False, "rot90")
        else:
            subprocess.run([*command, "hinge", "0"], check=True)
            verify(udid, True, "rot0")
    else:
        sys.exit("Expected book, folded or watch")
