"""Drives scripts/review-repair.ts through a REAL pseudo-terminal, answering each prompt only after it appears.
Verifies the interactive mechanics (correct answers, wrong hash prefix, Ctrl-D). It is NOT a human approval:
the approver name says so and all output goes to a temp directory. Run from the repo root: python3 scripts/verify/review-pty.py
"""
import os, pty, sys, time, select, json, tempfile, subprocess

def drive(answers, out_path):
    """Spawn review-repair in a pty; send each answer only after its prompt text appears."""
    pid, fd = pty.fork()
    if pid == 0:
        os.execvp("node", ["node", "scripts/review-repair.ts",
                           "packages/app/src/frontend/demo/recordings/cbc-repair1.json", "--out", out_path])
    buf = b""
    def read_until(marker, timeout=60):
        nonlocal buf
        end = time.time() + timeout
        while marker.encode() not in buf and time.time() < end:
            r, _, _ = select.select([fd], [], [], 0.5)
            if r:
                try:
                    chunk = os.read(fd, 65536)
                except OSError:
                    return False
                if not chunk:
                    return False
                buf += chunk
        return marker.encode() in buf
    for marker, ans in answers:
        if not read_until(marker):
            break
        if ans is None:           # simulate Ctrl-D / closed input at this prompt
            os.write(fd, b"\x04")
        else:
            os.write(fd, ans.encode() + b"\n")
        buf += b""                # keep reading from here
        buf = buf.split(marker.encode())[-1] if marker.encode() in buf else buf
    # drain to EOF
    end = time.time() + 30
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.5)
        if r:
            try:
                chunk = os.read(fd, 65536)
            except OSError:
                break
            if not chunk:
                break
            buf += chunk
        else:
            try:
                p, st = os.waitpid(pid, os.WNOHANG)
            except ChildProcessError:
                break
            if p:
                return buf.decode(errors="replace").replace("\r", ""), os.waitstatus_to_exitcode(st)
    _, st = os.waitpid(pid, 0)
    return buf.decode(errors="replace").replace("\r", ""), os.waitstatus_to_exitcode(st)

H = "1997f9669744"
NAME = "PTY MECHANICS TEST (not a human)"
cases = {
  "correct answers": [("change warning(s) above:", "4"), ("full name:", NAME), ("(" + H + "):", H)],
  "wrong hash prefix": [("change warning(s) above:", "4"), ("full name:", NAME), ("(" + H + "):", "deadbeefcafe")],
  "Ctrl-D at the first prompt": [("change warning(s) above:", None)],
}
for label, answers in cases.items():
    d = tempfile.mkdtemp()
    out = os.path.join(d, "approved.json")
    text, code = drive(answers, out)
    files = sorted(os.listdir(d))
    tail = [l for l in text.strip().split("\n") if l.strip()][-4:]
    print(f"### {label}: exit={code} files={files}")
    for l in tail: print("   ", l[:170])
    if label == "correct answers" and files:
        e = json.load(open(out))
        rec = [r for r in e["records"] if r["rule"]["layoutId"] == "cbc"][0]
        print("    approvedBy:", rec["approvalRecord"]["approvedBy"], "| hash bound:", rec["contentHash"] == rec["approvalRecord"]["ruleContentHash"], "| status:", rec["status"])
        v = subprocess.run(["node", "-e", "import('./packages/capture/dist/listener.js').then(({usableRecords})=>{const e=JSON.parse(require('fs').readFileSync('%s','utf8'));const r=usableRecords(e.records,new Date().toISOString());console.log('    print listener: usable='+r.usable.map(x=>x.rule.layoutId).join(',')+' rejected='+JSON.stringify(r.rejected))})" % out], capture_output=True, text=True)
        print(v.stdout.strip() or v.stderr.strip()[:200])
