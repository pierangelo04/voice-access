# OpenJev on Modal — testing deployment

Runs the open-source OpenJev System One server
([razorback16/openjev](https://github.com/razorback16/openjev)) on
Modal GPUs, for **testing only**. Same `POST /v1/systemone` wire API as
TypeSafe Jev, so `decision-core` works against it unchanged — just point
`TYPESAFE_BASE_URL` at the Modal URL.

This is the alternative to the Codiv hosted API: Pierangelo does not
want to use Codiv for now, so testing happens here instead.

## Variants (all in `app.py`)

| Function | GPU | Model | When to use |
| --- | --- | --- | --- |
| `serve_full` (**chosen by Pierangelo, 2 Dec 2026**) | L4, 24 GB | `openjev-latest` (DiffusionGemma 26B-A4B) | Testing with the full model. First boot takes minutes (18 GB weights + vLLM load). $0.80/hr, ~37.5 h per $30 credit. |
| `serve_light` | T4, 16 GB | `laya-1.0` (421M) | Cheap fallback only. Tiny weights, fast cold start, ~10 ms per short read. |
| `serve_light_cpu` | none | `laya-1.0` (421M) | Cheapest smoke test, no GPU. Slower, same API. |

Switch light to the other small model with one line in `app.py`:
`LIGHT_BACKEND = "verdict"` (151M, `verdict-1.4`).

> **Model name matters.** A light server only serves its own model name.
> When you point `decision-core` at `serve_light`, set
> `OPENJEV_MODEL=laya-1.0` (or `verdict-1.4`). `openjev-latest` only
> works against `serve_full`.

## Setup (Pierangelo must do this — no Modal account exists here)

```bash
# 1. Create a Modal account at https://modal.com (Starter: $30/month free credit)
# 2. Install the CLI and log in (opens a browser once)
pip install modal
modal setup

# 3. Create the bearer key the endpoint checks (OpenJev answers 403
#    without it, 401 with a wrong one). Pick a random key:
modal secret create openjev-auth OPENJEV_API_KEY=$(openssl rand -hex 32)
#    Save that key — it is also the TYPESAFE_API_KEY for decision-core.

# 4. Deploy from this folder (deploys all three functions; each gets its own URL)
cd modal
modal deploy app.py
```

Copy the URL from the deploy output, e.g.
`https://<workspace>--voice-access-openjev-serve-full.modal.run`.
There is one URL per function; the name in it tells you which variant
it is (`serve-full`, `serve-light`, `serve-light-cpu`). Use the
`serve-full` URL — that is the chosen variant.

## Point decision-core at it

```bash
cd ../packages/decision-core
cp .env.example .env   # if you have not already
```

In `.env`:

```bash
TYPESAFE_BASE_URL=https://<workspace>--voice-access-openjev-serve-full.modal.run
TYPESAFE_API_KEY=<redacted>   # same key as the openjev-auth Secret
OPENJEV_MODEL=openjev-latest  # openjev-latest for serve_full; laya-1.0 only for serve_light
```

Then `npm run playground` — it will use the live Modal endpoint instead
of the mock provider. Or run the smoke test directly:

```bash
MODAL_OPENJEV_URL=https://<workspace>--voice-access-openjev-serve-full.modal.run \
OPENJEV_API_KEY=<redacted> OPENJEV_MODEL=openjev-latest \
python3 test_modal.py
```

It POSTs the 3-question example from the OpenJev README and prints
latency + answers. It makes **no** live call without `MODAL_OPENJEV_URL`.

## Costs (Modal Starter, $30/month free credit)

Per-second billing, scale to zero — you pay (almost) only while a
container is actually up. GPU rates, modal.com/pricing (Nov 2026):

| GPU | $/hr | $30 buys (GPU only) |
| --- | --- | --- |
| T4, 16 GB | $0.59 | ~50.8 h |
| L4, 24 GB | $0.80 | ~37.5 h |
| A10, 24 GB | $1.10 | ~27.3 h |
| L40S, 48 GB | $1.95 | ~15.4 h |
| A100 40 GB | $2.10 | ~14.3 h |
| A100 80 GB | $2.50 | ~12.0 h |
| H100 | $3.95 | ~7.6 h |

CPU (~$0.047/core-hr) and memory (~$0.008/GiB-hr) are billed on top,
so real hours are a little less than the GPU-only numbers above.
The weights Volume persists between boots and is billed separately as
storage — small compared to GPU time, and it is what saves you
re-downloading 18 GB on every cold start.

> **Region warning.** Modal can apply a 1.5x/1.75x multiplier for
> broad/narrow region selections. `app.py` pins `region="us-east"`
> explicitly — do not remove the pin without checking the price on the
> deploy output.

## Cold start & keep-warm

* Light: seconds to ~1 minute (small weights, fast model load).
* Full: minutes on first boot (18 GB weights download once into the
  Volume, then vLLM loads the model). Later boots reuse the Volume.
* `scaledown_window=300` scales to zero after 5 idle minutes, so each
  new test session pays one cold start. While you are actively testing,
  you can keep one container warm by adding `min_containers=1` to the
  function in `app.py` — billed continuously while set, so remove it
  when you stop.

## Stop it (so it stops billing)

```bash
modal app stop voice-access-openjev
```

This stops the running functions; with `scaledown_window` they would
also scale to zero on their own after 5 idle minutes. The
`openjev-weights` Volume stays (that is intentional — it holds the
downloaded weights). Delete it only if you want to re-download
everything: `modal volume delete openjev-weights`.

## Fallback: prebuilt Docker image

If the from-source image build for `serve_full` fails, `app.py` has a
commented-out alternative: the prebuilt image
`razorback16/openjev:0.7.0` (CUDA 13, vLLM pinned commit + patches
already applied by upstream). Uncomment it and comment out the
`image_full` built from the repo. The light variants are unaffected.

## What is NOT verified here

* No Modal account or token exists on the machine that wrote this, so
  `modal deploy` has never run. The Modal SDK calls were checked
  against modal 1.7.0, but deploy is the ground truth — read its error
  if it fails.
* No live call to OpenJev on Modal has been made. `test_modal.py`
  only runs once you set `MODAL_OPENJEV_URL`.
