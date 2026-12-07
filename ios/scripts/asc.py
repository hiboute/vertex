#!/usr/bin/env python3
"""Small App Store Connect API client for the TestFlight workflow (stdlib + openssl).

  asc.py wait-build <bundle id> <version> <build>
      Waits until Apple has processed the uploaded build (VALID), then prints
      its TestFlight state and the internal groups that will get it.

Env: ASC_KEY_PATH (.p8), ASC_KEY_ID, ASC_ISSUER_ID.
"""
import base64, json, os, subprocess, sys, time, urllib.error, urllib.parse, urllib.request

API = "https://api.appstoreconnect.apple.com"


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def der_to_raw(sig: bytes) -> bytes:
    # openssl gives an ASN.1 SEQUENCE { INTEGER r, INTEGER s }; JWT ES256 wants r||s.
    assert sig[0] == 0x30
    i = 2 if sig[1] < 0x80 else 2 + (sig[1] & 0x7F)
    out = b""
    for _ in range(2):
        assert sig[i] == 0x02
        n = sig[i + 1]
        out += sig[i + 2 : i + 2 + n].lstrip(b"\0").rjust(32, b"\0")
        i += 2 + n
    return out


def token() -> str:
    now = int(time.time())
    head = b64(json.dumps({"alg": "ES256", "kid": os.environ["ASC_KEY_ID"], "typ": "JWT"}).encode())
    body = b64(json.dumps({"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 1000,
                           "aud": "appstoreconnect-v1"}).encode())
    sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", os.environ["ASC_KEY_PATH"]],
                         input=f"{head}.{body}".encode(), capture_output=True, check=True).stdout
    return f"{head}.{body}.{b64(der_to_raw(sig))}"


def get(path: str, **params) -> dict:
    url = API + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token()})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"::error::App Store Connect {e.code} on {path}: {e.read().decode()[:500]}")


def wait_build(bundle_id: str, version: str, build: str, timeout_s: int = 3600) -> None:
    apps = get("/v1/apps", **{"filter[bundleId]": bundle_id})["data"]
    if not apps:
        sys.exit(f"::error::No App Store Connect app with bundle id {bundle_id}")
    app = apps[0]["id"]
    deadline = time.time() + timeout_s
    state = None
    while time.time() < deadline:
        found = get("/v1/builds", **{"filter[app]": app, "filter[version]": build,
                                     "filter[preReleaseVersion.version]": version,
                                     "include": "buildBetaDetail"})
        if found["data"]:
            b = found["data"][0]
            state = b["attributes"]["processingState"]
            print(f"build {version} ({build}): {state}", flush=True)
            if state == "VALID":
                detail = next((x for x in found.get("included", []) if x["type"] == "buildBetaDetails"), None)
                if detail:
                    print("TestFlight internal state:", detail["attributes"].get("internalBuildState"))
                groups = get(f"/v1/apps/{app}/betaGroups")["data"]
                for g in groups:
                    a = g["attributes"]
                    if a.get("isInternalGroup"):
                        print(f"internal group {a['name']}: all builds={a.get('hasAccessToAllBuilds')}")
                return
            if state in ("FAILED", "INVALID"):
                sys.exit(f"::error::Apple rejected build {build}: {state}")
        else:
            print(f"build {version} ({build}) not visible yet", flush=True)
        time.sleep(30)
    sys.exit(f"::error::Build {build} still {state} after {timeout_s // 60} min")


if __name__ == "__main__":
    if len(sys.argv) == 5 and sys.argv[1] == "wait-build":
        wait_build(*sys.argv[2:])
    else:
        sys.exit(__doc__)
