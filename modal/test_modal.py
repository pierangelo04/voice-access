#!/usr/bin/env python3
"""Smoke-test a deployed OpenJev on Modal (or any OpenJev server).

POSTs the 3-question example from the OpenJev README to
``POST {url}/v1/systemone`` and prints latency + answers.

    MODAL_OPENJEV_URL=https://<workspace>--voice-access-openjev-serve-light.modal.run \
    OPENJEV_API_KEY=<redacted> \
    OPENJEV_MODEL=laya-1.0 \
    python3 test_modal.py

No live call happens without MODAL_OPENJEV_URL set: the script exits
with a usage message instead. Stdlib only, no extra dependencies.

Env vars:
    MODAL_OPENJEV_URL   Base URL of the deployed Modal endpoint (required).
                        Use the serve_light URL for the light model, the
                        serve_full URL for openjev-latest.
    OPENJEV_API_KEY     Bearer key for the endpoint (the OPENJEV_API_KEY
                        from the Modal Secret). Required by our deployment:
                        the server answers 403 without it, 401 if wrong.
    OPENJEV_MODEL       Model id sent in the request body. Default
                        "openjev-latest" — but the LIGHT server only serves
                        its own model name, so set laya-1.0 (or verdict-1.4)
                        when testing serve_light / serve_light_cpu.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

# The 3-question example from the OpenJev README ("Try it" section).
STATE = "Everything is down and we have a demo with our biggest client at noon."
QUESTIONS = {
    "urgent": {
        "type": "noul",
        "instructions": "Does the customer need a reply within the hour?",
    },
    "team": {
        "type": "choice",
        "instructions": "Which team should handle it?",
        "criteria": {
            "outage": "service down",
            "billing": "charges, refunds",
            "feature": "requests, how-to",
        },
    },
    "tone": {
        "type": "score",
        "instructions": "How upset is the customer?",
        "criteria": ["calm", "annoyed", "furious"],
    },
}


def main() -> int:
    base_url = os.environ.get("MODAL_OPENJEV_URL", "").rstrip("/")
    if not base_url:
        print(
            "No live call made: set MODAL_OPENJEV_URL to the deployed Modal endpoint URL.\n"
            "Example:\n"
            "  MODAL_OPENJEV_URL=https://<workspace>--voice-access-openjev-serve-light.modal.run \\\n"
            "  OPENJEV_API_KEY=<redacted> OPENJEV_MODEL=laya-1.0 python3 test_modal.py",
            file=sys.stderr,
        )
        return 2

    api_key = os.environ.get("OPENJEV_API_KEY", "")
    model = os.environ.get("OPENJEV_MODEL", "openjev-latest")
    if not api_key:
        print("Warning: OPENJEV_API_KEY is not set — the server will answer 403.", file=sys.stderr)

    # 1. The server is up and serving this model?
    models_url = f"{base_url}/v1/models"
    req = urllib.request.Request(models_url, headers=_auth_headers(api_key))
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            models = json.loads(resp.read())
        names = [m.get("name") for m in models.get("data", [])]
        print(f"GET /v1/models -> {names}")
        if names and model not in names and model not in ("jev-latest", "jev-preview"):
            print(f"Warning: model {model!r} is not in the server's model list.", file=sys.stderr)
    except urllib.error.HTTPError as exc:
        print(f"GET /v1/models -> HTTP {exc.code}: {exc.read().decode(errors='replace')}", file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001 - report and exit, this is a test script
        print(f"GET /v1/models failed: {exc}", file=sys.stderr)
        return 1

    # 2. The actual System One call.
    body = json.dumps({"model": model, "state": STATE, "questions": QUESTIONS}).encode()
    req = urllib.request.Request(
        f"{base_url}/v1/systemone",
        data=body,
        headers={"Content-Type": "application/json", **_auth_headers(api_key)},
        method="POST",
    )
    started = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            elapsed_ms = (time.monotonic() - started) * 1000
            payload = json.loads(resp.read())
            server_timing = resp.headers.get("Server-Timing", "")
    except urllib.error.HTTPError as exc:
        elapsed_ms = (time.monotonic() - started) * 1000
        print(f"POST /v1/systemone -> HTTP {exc.code} in {elapsed_ms:.0f} ms", file=sys.stderr)
        print(exc.read().decode(errors="replace"), file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001
        print(f"POST /v1/systemone failed: {exc}", file=sys.stderr)
        return 1

    print(f"POST /v1/systemone -> {resp.status} in {elapsed_ms:.0f} ms"
          + (f" (Server-Timing: {server_timing})" if server_timing else ""))
    print(f"model: {payload.get('model')}")
    print(f"usage: {payload.get('usage')}")
    answers = payload.get("answers", {})
    for name, answer in answers.items():
        print(f"  {name}: {json.dumps(answer)}")
    return 0


def _auth_headers(api_key: str) -> dict:
    return {"Authorization": f"Bearer {api_key}"} if api_key else {}


if __name__ == "__main__":
    raise SystemExit(main())
