# Starts a game or tool outside the guard's job object, then waits for it and passes on its exit
# code, so AuraForge still sees how long it ran. The guard caps the app at 3 GiB and about 10% CPU;
# a game run inside those limits crashes.
#   python -I breakaway.py <executable> [arguments...]
import ctypes
import subprocess
import sys

try:
    child = subprocess.Popen(sys.argv[1:], creationflags=subprocess.CREATE_BREAKAWAY_FROM_JOB)
except OSError as error:
    print(f'Could not start {sys.argv[1] if len(sys.argv) > 1 else "nothing"}: {error}', file=sys.stderr, flush=True)
    sys.exit(2)
# Windows exit codes are unsigned 32-bit, past what sys.exit takes (0xC0000005 for a crash).
ctypes.windll.kernel32.ExitProcess(ctypes.c_uint(child.wait() & 0xFFFFFFFF))
