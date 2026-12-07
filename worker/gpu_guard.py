"""
Shared-GPU safety for the workers.

On a server where the GPU is shared with other services, two rules apply:
  1. Only one worker uses the GPU at a time (a file lock, held until the process exits).
  2. A worker uses the GPU only if enough memory is free; otherwise it runs on the CPU.

Configure with:
  GPU_LOCK_FILE        path of the lock file (unset = no lock, e.g. on a desktop)
  GPU_MIN_FREE_MB      minimum free GPU memory needed to use CUDA (default 0 = no check)
  GPU_LOCK_TIMEOUT_S   how long to wait for the lock before falling back to the CPU (default 900)
"""
import os
import subprocess
import sys
import time

_lock_handle = None


def _log(msg):
    print(f"[gpu] {msg}", file=sys.stderr, flush=True)


def _free_mb():
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=10,
        )
        return int(out.stdout.strip().splitlines()[0])
    except Exception:
        return None


def _acquire_lock():
    global _lock_handle
    if _lock_handle is not None:
        return True
    path = os.environ.get("GPU_LOCK_FILE")
    if not path:
        return True
    try:
        import fcntl
    except ImportError:  # Windows: no shared-server lock needed
        return True
    timeout = float(os.environ.get("GPU_LOCK_TIMEOUT_S", "900"))
    handle = open(path, "a+")
    start = time.time()
    waited = False
    while True:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            _lock_handle = handle  # released by the OS when the process exits
            return True
        except BlockingIOError:
            if not waited:
                _log("Another job is using the GPU; waiting for it to finish...")
                waited = True
            if time.time() - start > timeout:
                handle.close()
                return False
            time.sleep(1)


def gpu_allowed(label="model"):
    """Take the GPU lock and check free memory. True means CUDA may be used."""
    if not _acquire_lock():
        _log(f"GPU still busy; running {label} on the CPU.")
        return False
    min_free = int(os.environ.get("GPU_MIN_FREE_MB", "0"))
    if min_free > 0:
        free = _free_mb()
        if free is None or free < min_free:
            _log(f"Only {free} MB GPU memory free (need {min_free}); running {label} on the CPU.")
            return False
    return True
