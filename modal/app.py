"""Modal deployment of OpenJev for voice-access — TESTING ONLY.

Serves the open-source System One decision server
(https://github.com/razorback16/openjev) on Modal GPUs, with the same
``POST /v1/systemone`` wire API as TypeSafe Jev, so ``decision-core``
works against it unchanged — just point ``TYPESAFE_BASE_URL`` at the
Modal URL (see modal/README.md).

Three variants in one file; Pierangelo chose the FULL model for
testing (2 Dec 2026):

* ``serve_full`` (CHOSEN) — L4 GPU (24 GB, the cheapest that fits it),
  the full ``openjev-latest`` model (DiffusionGemma 26B-A4B NVFP4,
  weights ~18 GB) through vLLM. First boot downloads the weights and
  takes minutes; the image build itself is long (vLLM from the pinned
  commit, see below). $0.80/hr, ~37.5 GPU-hours per $30 free credit.
* ``serve_light`` — T4 GPU (16 GB), ``OPENJEV_BACKEND=laya``
  (421M encoder, ~2.5 GB GPU, ~10 ms on a short state). Tiny weights,
  fast cold start, same ``/v1/systemone`` API. ``verdict-1.4`` is a
  one-line switch (see the ``LIGHT_BACKEND`` constant below).
  Kept only as a cheap fallback, NOT the testing default.
* ``serve_light_cpu`` — same light backend with no GPU at all
  (``OPENJEV_DEVICE=cpu``). Slowest, cheapest, good for a smoke test.

Auth: OpenJev checks ``Authorization: Bearer <key>`` natively when the
``OPENJEV_API_KEY`` env var is set (403 without a key, 401 with a wrong
one), so the endpoint is NOT open to the world. The key comes from a
Modal Secret called ``openjev-auth`` — create it before deploying (see
modal/README.md). ``decision-core`` sends the same key as
``TYPESAFE_API_KEY``.

Costs (Modal Starter: $30/month free credit, per-second billing, scale
to zero — see modal/README.md for the table): T4 $0.59/hr, L4 $0.80/hr,
plus a little CPU/memory. $30 buys ~50 GPU-hours on T4, ~37 on L4.
Region is pinned to ``us-east``: Modal can apply a 1.5x/1.75x multiplier
for broad/narrow region selections, so do not leave the region open.

Honest limits (read before you deploy):
* Nothing here has ever run on Modal — there is no Modal account or
  token on the machine that wrote this file. The Modal SDK calls used
  were checked against modal 1.7.0, but ``modal deploy`` itself is
  unverified. If deploy fails, the error message is the ground truth.
* The full-model image build follows OpenJev's own "without Docker"
  instructions verbatim (pinned vLLM commit + two patches). The first
  build is slow; if it fails, the fallback is the prebuilt Docker image
  ``razorback16/openjev:0.7.0`` — see modal/README.md, "Fallback".
* Cold start on the full variant is minutes on first boot (18 GB
  weights, then vLLM load). The light variant is seconds to ~1 minute.
  ``scaledown_window=300`` scales to zero after 5 idle minutes, so
  every new test session pays one cold start unless you set
  ``min_containers=1`` while testing (billed continuously while set).
"""

import os
import subprocess
import sys
import time
import urllib.request

import modal

app = modal.App("voice-access-openjev")

# ---------------------------------------------------------------------------
# Shared config
# ---------------------------------------------------------------------------

OPENJEV_REPO = "https://github.com/razorback16/openjev.git"
OPENJEV_REF = "main"  # upstream has no release tag for the server; main is what the Docker image builds from.
VLLM_COMMIT = "a3e0243b1c3ea313b902a43b0f6559fb4148ff81"  # the commit OpenJev's image pins
HF_CACHE = "/root/.cache/huggingface"  # HF weights cache, persisted on a Volume so the 18 GB downloads once
REGION = "us-east"  # pinned: Modal can multiply GPU prices 1.5x/1.75x for broad/narrow region selections

# Light backend: "laya" (421M, default) or "verdict" (151M, one-line switch).
LIGHT_BACKEND = "laya"

# The Modal Secret holding the bearer key OpenJev checks natively
# (OPENJEV_API_KEY env var -> 403 without key, 401 with a wrong one).
# Create it first: `modal secret create openjev-auth OPENJEV_API_KEY=<redacted>`
auth = modal.Secret.from_name("openjev-auth", required_keys=["OPENJEV_API_KEY"])

# Persistent weights cache. The full model's weights (~18 GB) download once
# into this volume; later boots reuse them. The light weights (~1 GB) too.
weights = modal.Volume.from_name("openjev-weights", create_if_missing=True)


def _wait_for_http(url: str, timeout_s: int, label: str) -> None:
    """Poll url until it answers 200, or raise. Used to sequence vLLM -> OpenJev."""
    deadline = time.time() + timeout_s
    last_error: Exception | None = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=5) as resp:
                if resp.status == 200:
                    return
        except Exception as exc:  # noqa: BLE001 - keep polling on any failure
            last_error = exc
        time.sleep(10)
    raise RuntimeError(f"{label} did not answer {url} within {timeout_s}s (last error: {last_error})")


# ---------------------------------------------------------------------------
# Images
# ---------------------------------------------------------------------------

# Full model: build OpenJev from the repo + vLLM from the pinned commit,
# following OpenJev's "without Docker" instructions verbatim:
#   git clone vllm, checkout $VLLM_COMMIT
#   sed MAX_LOGPROB_TOKEN_IDS 128 -> 512 (choices of >128 options need it)
#   python docker/patches/vision_prefix_lm.py ... (bidirectional attention in images)
#   VLLM_USE_PRECOMPILED=1 pip install -e .  (precompiled wheel for that commit)
#   pip install -e openjev
# The precompiled wheel avoids compiling vLLM from source, but the image
# build is still slow on first run (large downloads). If this build fails,
# use the prebuilt image fallback in modal/README.md instead.
image_full = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git")
    .run_commands(
        f"git clone {OPENJEV_REPO} /opt/openjev",
        "git clone https://github.com/vllm-project/vllm.git /opt/vllm",
        f"cd /opt/vllm && git checkout {VLLM_COMMIT}",
        "sed -i 's/^MAX_LOGPROB_TOKEN_IDS = 128$/MAX_LOGPROB_TOKEN_IDS = 512/' "
        "/opt/vllm/vllm/sampling_params.py",
        "python /opt/openjev/docker/patches/vision_prefix_lm.py "
        "/opt/vllm/vllm/model_executor/models/diffusion_gemma.py",
    )
    .run_commands(
        f"VLLM_USE_PRECOMPILED=1 VLLM_PRECOMPILED_WHEEL_COMMIT={VLLM_COMMIT} "
        "pip install -e /opt/vllm",
        "pip install -e /opt/openjev",
    )
    .env({"HF_HOME": HF_CACHE, "OPENJEV_HOST": "0.0.0.0", "OPENJEV_PORT": "8080"})
)

# Prebuilt Docker image fallback for the full model (same server, already
# built by upstream: razorback16/openjev:0.7.0, CUDA 13). Uncomment to use
# it instead of image_full if the from-source build fails. Modal adds its
# own Python on top; the image's OpenJev/vLLM stay as upstream built them.
# image_full = modal.Image.from_registry(
#     "razorback16/openjev:0.7.0", add_python="3.12"
# ).env({"HF_HOME": HF_CACHE, "OPENJEV_HOST": "0.0.0.0", "OPENJEV_PORT": "8080"})

# Light model (GPU): the small encoder backends need PyTorch (the openjev
# package itself does not depend on it) plus the laya/verdict extras.
# Base deps come from `pip install -e /opt/openjev[laya,verdict]`.
image_light_gpu = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git")
    .run_commands(f"git clone {OPENJEV_REPO} /opt/openjev")
    .pip_install("torch")  # default PyPI wheel = CUDA build, for the T4
    .run_commands("pip install -e '/opt/openjev[laya,verdict]'")
    .env({"HF_HOME": HF_CACHE, "OPENJEV_HOST": "0.0.0.0", "OPENJEV_PORT": "8080"})
)

# Light model (CPU-only): same server, CPU torch, no GPU at all.
image_light_cpu = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git")
    .run_commands(f"git clone {OPENJEV_REPO} /opt/openjev")
    .pip_install("torch", index_url="https://download.pytorch.org/whl/cpu")
    .run_commands("pip install -e '/opt/openjev[laya,verdict]'")
    .env({"HF_HOME": HF_CACHE, "OPENJEV_HOST": "0.0.0.0", "OPENJEV_PORT": "8080"})
)


# ---------------------------------------------------------------------------
# Full model — L4 (24 GB, cheapest GPU that fits DiffusionGemma 26B NVFP4)
# ---------------------------------------------------------------------------

@app.function(
    image=image_full,
    gpu="L4",
    volumes={HF_CACHE: weights},
    secrets=[auth],
    scaledown_window=300,  # scale to zero after 5 idle minutes
    timeout=86400,  # container lifetime cap (Modal max); recycled after a day
    region=REGION,
)
@modal.web_server(port=8080, startup_timeout=1800)  # first boot: weights + vLLM load take minutes
def serve_full():
    """Full openjev-latest on L4. vLLM first, then OpenJev on top of it."""
    env = dict(
        os.environ,
        HF_HOME=HF_CACHE,
        # OpenJev's default upstream is already http://127.0.0.1:8000;
        # set explicitly so the wiring is visible.
        OPENJEV_UPSTREAM="http://127.0.0.1:8000",
        OPENJEV_UPSTREAM_MODEL="dgemma",
        OPENJEV_HOST="0.0.0.0",
        OPENJEV_PORT="8080",
    )
    # vLLM serves the weights on :8000 (flags verbatim from OpenJev's README).
    vllm = subprocess.Popen(
        [
            sys.executable, "-m", "vllm", "serve",
            "nvidia/diffusiongemma-26B-A4B-it-NVFP4",
            "--served-model-name", "dgemma",
            "--host", "127.0.0.1", "--port", "8000",
            "--diffusion-config", '{"canvas_length": 64}',
            "--max-logprobs", "32",
            "--enable-prefix-caching",
            "--async-scheduling",
            "--attention-backend", "TRITON_ATTN",
            "--limit-mm-per-prompt", '{"image": 8, "video": 0}',
            "--enable-auto-tool-choice",
            "--tool-call-parser", "gemma4",
            "--reasoning-parser", "gemma4",
            "--override-generation-config", '{"max_new_tokens": null}',
        ],
        env=env,
    )
    # Wait for vLLM before starting OpenJev: its warmup reads would fail
    # against a vLLM that is still loading weights.
    _wait_for_http("http://127.0.0.1:8000/health", timeout_s=1500, label="vLLM")
    openjev = subprocess.Popen([sys.executable, "-m", "openjev"], env=env)
    _wait_for_http("http://127.0.0.1:8080/v1/models", timeout_s=300, label="OpenJev")
    return vllm, openjev  # Modal keeps the container alive while :8080 answers


# ---------------------------------------------------------------------------
# Light model — T4 (cheap fallback only; Pierangelo chose serve_full)
# ---------------------------------------------------------------------------

@app.function(
    image=image_light_gpu,
    gpu="T4",
    volumes={HF_CACHE: weights},
    secrets=[auth],
    scaledown_window=300,
    timeout=86400,
    region=REGION,
    env={"OPENJEV_BACKEND": LIGHT_BACKEND},  # "laya" (421M) — or "verdict" (151M)
)
@modal.web_server(port=8080, startup_timeout=600)
def serve_light():
    """Light encoder backend on T4. Same /v1/systemone API, tiny weights.

    NOTE: this server answers only for its own model name — send
    OPENJEV_MODEL=laya-1.0 (or verdict-1.4) from decision-core, NOT
    openjev-latest. The full server (serve_full) is the one that serves
    openjev-latest.
    """
    env = dict(os.environ, HF_HOME=HF_CACHE, OPENJEV_HOST="0.0.0.0", OPENJEV_PORT="8080")
    proc = subprocess.Popen([sys.executable, "-m", "openjev"], env=env)
    _wait_for_http("http://127.0.0.1:8080/v1/models", timeout_s=300, label="OpenJev")
    return proc


# ---------------------------------------------------------------------------
# Light model — CPU only (cheapest smoke test, no GPU)
# ---------------------------------------------------------------------------

@app.function(
    image=image_light_cpu,
    cpu=2.0,
    memory=8192,
    volumes={HF_CACHE: weights},
    secrets=[auth],
    scaledown_window=300,
    timeout=86400,
    region=REGION,
    env={"OPENJEV_BACKEND": LIGHT_BACKEND, "OPENJEV_DEVICE": "cpu"},
)
@modal.web_server(port=8080, startup_timeout=600)
def serve_light_cpu():
    """Light encoder backend on CPU only. Slowest, cheapest, same API.

    Same model-name note as serve_light: use OPENJEV_MODEL=laya-1.0
    (or verdict-1.4) from decision-core.
    """
    env = dict(os.environ, HF_HOME=HF_CACHE, OPENJEV_HOST="0.0.0.0", OPENJEV_PORT="8080")
    proc = subprocess.Popen([sys.executable, "-m", "openjev"], env=env)
    _wait_for_http("http://127.0.0.1:8080/v1/models", timeout_s=300, label="OpenJev")
    return proc
