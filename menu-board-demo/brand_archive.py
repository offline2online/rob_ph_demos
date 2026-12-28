#!/usr/bin/env python3
"""Take a brand out of the live menu, or put it back.

  python3 brand_archive.py save KFC                          # write brand-backups/kfc.json
  python3 brand_archive.py remove KFC [--go]                 # needs an up-to-date backup
  python3 brand_archive.py restore brand-backups/kfc.json [--go]

Covers the brand with its offer boards, its products (photos included), its
stores' Local Feature picks and its categories. Nothing is written without --go.
Backups hold Firestore's own typed values, so a restore is exact.
"""
import json, os, sys, urllib.error, urllib.request

ROOT = "projects/rob-ph-demos/databases/(default)/documents"
API = "https://firestore.googleapis.com/v1/" + ROOT
HERE = os.path.dirname(os.path.abspath(__file__))
MAX_BYTES = 6_000_000   # Firestore refuses a commit over 10 MB


def call(path, body=None):
    req = urllib.request.Request(API + path, json.dumps(body).encode() if body else None,
                                 {"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=90))


def collection(name):
    docs, token = {}, ""
    while True:
        page = call(f"/{name}?pageSize=100" + (f"&pageToken={token}" if token else ""))
        for d in page.get("documents", []):
            docs[f"{name}/" + d["name"].rsplit("/", 1)[1]] = {"fields": d.get("fields", {}), "updateTime": d["updateTime"]}
        token = page.get("nextPageToken")
        if not token:
            return docs


def read_live():
    return {**collection("items"), **collection("localFeatured"), **collection("menuboard")}


def text(value):
    return (value or {}).get("stringValue", "")


def listing(live, name):
    return live["menuboard/" + name]["fields"]["data"]["arrayValue"].get("values", [])


def snapshot(live, brand):
    """Everything belonging to one brand."""
    brands = listing(live, "brands")
    at = [i for i, b in enumerate(brands) if text(b["mapValue"]["fields"].get("name")).lower() == brand.lower()]
    if len(at) != 1:
        sys.exit(f"{brand}: found {len(at)} brands with that name")
    entry = brands[at[0]]
    brand_id = text(entry["mapValue"]["fields"]["id"])
    items = {p: d["fields"] for p, d in live.items() if p.startswith("items/") and text(d["fields"].get("brand")) == brand_id}
    skus = {text(f.get("sku")) for f in items.values()}
    picks = {p: {k: v for k, v in d["fields"].items() if k in skus} for p, d in live.items() if p.startswith("localFeatured/")}
    used = {text(f.get("category")) for f in items.values()}
    return {"brand": entry, "position": at[0], "items": items,
            "localFeatured": {p: f for p, f in picks.items() if f},
            "categories": [c for c in listing(live, "categories") if text(c) in used]}


def put(live, path, fields):
    pre = {"updateTime": live[path]["updateTime"]} if path in live else {"exists": False}
    return {"update": {"name": f"{ROOT}/{path}", "fields": fields}, "currentDocument": pre}


def with_list(live, name, values):
    return put(live, "menuboard/" + name, {**live["menuboard/" + name]["fields"], "data": {"arrayValue": {"values": values}}})


def remove_writes(live, backup):
    writes = [with_list(live, "brands", [b for b in listing(live, "brands") if b != backup["brand"]])]
    for path, picks in backup["localFeatured"].items():
        writes.append(put(live, path, {k: v for k, v in live[path]["fields"].items() if k not in picks}))
    for path in backup["items"]:
        writes.append({"delete": f"{ROOT}/{path}", "currentDocument": {"updateTime": live[path]["updateTime"]}})
    return writes


def restore_writes(live, backup):
    brands = list(listing(live, "brands"))
    new_id = text(backup["brand"]["mapValue"]["fields"]["id"])
    if any(text(b["mapValue"]["fields"]["id"]) == new_id for b in brands):
        sys.exit("That brand is already in the live menu.")
    clash = [p for p in backup["items"] if p in live]
    if clash:
        sys.exit(f"Products already exist: {clash}")
    writes = [put(live, p, f) for p, f in backup["items"].items()]
    for path, picks in backup["localFeatured"].items():
        writes.append(put(live, path, {**live.get(path, {"fields": {}})["fields"], **picks}))
    cats = listing(live, "categories")
    missing = [c for c in backup["categories"] if c not in cats]
    if missing:
        writes.append(with_list(live, "categories", cats + missing))
    brands.insert(backup["position"], backup["brand"])
    return writes + [with_list(live, "brands", brands)]   # brand last: it switches the boards on


def commit(writes, go):
    batches, size = [[]], 0
    for w in writes:
        n = len(json.dumps(w))
        if batches[-1] and size + n > MAX_BYTES:
            batches.append([]); size = 0
        batches[-1].append(w); size += n
    print(f"{len(writes)} changes in {len(batches)} step(s)" + ("" if go else " - dry run, add --go to apply"))
    for b in batches if go else []:
        try:
            print("  applied", len(call(":commit", {"writes": b})["writeResults"]))
        except urllib.error.HTTPError as e:
            sys.exit(f"Stopped: {e.code} {e.read()[:500]}")


def describe(b):
    boards = b["brand"]["mapValue"]["fields"].get("templates", {}).get("arrayValue", {}).get("values", [])
    print(f'{text(b["brand"]["mapValue"]["fields"]["name"])}: {len(b["items"])} products, {len(boards)} boards, '
          f'picks in {list(b["localFeatured"])}, {len(b["categories"])} categories')


def main():
    args = [a for a in sys.argv[1:] if a != "--go"]
    go = "--go" in sys.argv
    if len(args) != 2 or args[0] not in ("save", "remove", "restore"):
        sys.exit(__doc__)
    action, what = args
    live = read_live()
    if action == "restore":
        backup = json.load(open(what, encoding="utf-8"))
        describe(backup)
        return commit(restore_writes(live, backup), go)
    now = snapshot(live, what)
    describe(now)
    path = os.path.join(HERE, "brand-backups", what.lower().replace(" ", "-") + ".json")
    if action == "save":
        os.makedirs(os.path.dirname(path), exist_ok=True)
        json.dump(now, open(path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        return print("saved", path, os.path.getsize(path), "bytes")
    if not os.path.exists(path) or json.load(open(path, encoding="utf-8")) != now:
        sys.exit("The backup is missing or older than the live menu. Run save first.")
    commit(remove_writes(live, now), go)


if __name__ == "__main__":
    main()
