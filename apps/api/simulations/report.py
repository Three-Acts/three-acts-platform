"""python3 simulations/report.py RUN_FOLDER... prints what failed, grouped, with one example of each."""
import collections, glob, json, sys
rows = [json.loads(line) for folder in sys.argv[1:] for line in open(folder + "/results.jsonl")]
groups = collections.defaultdict(list)
for row in rows:
    for f in row["failed"]: groups[("FAILED", f["step"], f["name"])].append((row, f["detail"]))
    for a in row["anomalies"]: groups[("ODD", a["step"], a["kind"])].append((row, a["detail"]))
print(len(rows), "websites,", sum(r["passed"] for r in rows), "clean,", sum(r["checks"] for r in rows), "checks,", sum(r["counts"].get("requests", 0) for r in rows), "requests")
for (kind, step, name), found in sorted(groups.items(), key=lambda g: -len(g[1])):
    row, detail = found[0]
    print(f"\n{kind} x{len(found)} on {len({r['id'] for r, _ in found})} [{step}] {name}\n   {row['number']} {row['site']} {row['mood']['network']}: {str(detail)[:520]}")
totals = collections.Counter()
for r in rows: totals.update(r["counts"])
print("\n", dict(totals))
