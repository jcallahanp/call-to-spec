#!/usr/bin/env python3
"""Import the call-to-spec Boomi pack into YOUR Boomi account with the Platform API (Python 3.9+, standard library only).

    python3 boomi/import.py --dry-run                     # no network, no credentials needed: checks the pack, prints the plan
    python3 boomi/import.py                               # create (or update) the 8 components in folder "Call-to-Spec"
    python3 boomi/import.py --deploy <environment-id>     # ...then package and deploy both processes to that environment

Environment variables (nothing is read from files, nothing is printed):
    BOOMI_ACCOUNT_ID    your account id, e.g. mycompany-AB12CD (Settings > Account Information)
    BOOMI_USERNAME      the email you sign in to Boomi with
    BOOMI_API_TOKEN     a Platform API token (Settings > Account Information and Setup > Platform API Tokens)
    CTS_WORKER_URL      your call-to-spec Worker, e.g. https://call-to-spec-api.<you>.workers.dev (no trailing slash)
    CTS_REVIEW_SECRET   optional, only with --deploy: your Worker's REVIEW_SECRET; sets "Worker Bearer" as an encrypted
                        environment extension. Without it, set the extension in the UI (docs/boomi.md, step 4).

Re-running is safe: a component with the same name in the target folder is updated, not duplicated.
Component ids are written to boomi/ids.local.json (git-ignored) so you can find them again.
"""
import argparse, base64, json, os, re, sys, time, urllib.error, urllib.request
import xml.dom.minidom
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = "https://api.boomi.com/api/rest/v1"
PLACEHOLDER = re.compile(r"\{\{([A-Z_]+)(?::([^}]+))?\}\}")
PROCESSES = ["CTS Call Ingest", "CTS Build Kickoff"]
SECRETS = "CTS Call Secrets"
BEARER_KEY = "3b9e1c55-2f4a-4d0e-8c6b-a1d27e90c4f3"  # property key of "Worker Bearer" inside CTS Call Secrets (fixed by the pack)


def fail(msg):
    sys.exit(f"ERROR: {msg}")


def load_pack():
    m = json.loads((HERE / "manifest.json").read_text())
    comps = []
    for c in m["components"]:
        text = (HERE / c["file"]).read_text()
        try:
            xml.dom.minidom.parseString(text.encode())
        except Exception as e:  # noqa: BLE001
            fail(f"{c['file']} is not valid XML: {e}")
        if f'name="{c["name"]}"' not in text:
            fail(f"{c['file']}: name does not match the manifest ({c['name']})")
        comps.append({**c, "xml": text})
    names = [c["name"] for c in comps]
    for i, c in enumerate(comps):  # dependencies must come first
        for d in c["depends"]:
            if d not in names[:i]:
                fail(f"{c['name']} depends on {d}, which is not imported before it")
    return m, comps


def render(xml_text, ids, worker_url, folder_id):
    def sub(mt):
        kind, arg = mt.group(1), mt.group(2)
        if kind == "ID":
            if arg not in ids:
                fail(f"unresolved reference to {arg}")
            return ids[arg]
        if kind == "WORKER_URL":
            return worker_url
        fail(f"unknown placeholder {mt.group(0)}")
    out = PLACEHOLDER.sub(sub, xml_text)
    # Target folder (and componentId when updating) go on the root element.
    out = out.replace("<bns:Component ", f'<bns:Component folderId="{folder_id}" ', 1)
    if "{{" in out:
        fail("placeholder left after substitution")
    xml.dom.minidom.parseString(out.encode())
    return out


class Boomi:
    def __init__(self, account, user, token):
        self.base = f"{API}/{account}"
        self.auth = "Basic " + base64.b64encode(f"BOOMI_TOKEN.{user}:{token}".encode()).decode()

    def call(self, method, path, body=None, xml_body=False):
        data = None if body is None else (body if isinstance(body, str) else json.dumps(body)).encode()
        ct = "application/xml" if xml_body else "application/json"
        req = urllib.request.Request(f"{self.base}/{path}", data=data, method=method,
                                     headers={"Authorization": self.auth, "Content-Type": ct, "Accept": ct})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    txt = r.read().decode()
                    return txt if xml_body else (json.loads(txt) if txt.strip() else {})
            except urllib.error.HTTPError as e:
                msg = e.read().decode()[:600]
                if e.code in (429, 503) and attempt < 3:  # Platform API rate limit: back off and retry
                    time.sleep(2 * (attempt + 1)); continue
                if e.code == 401:
                    fail("Boomi said 401: check BOOMI_ACCOUNT_ID, BOOMI_USERNAME and BOOMI_API_TOKEN "
                         "(the token must belong to that user, and the user needs API access).")
                fail(f"{method} {path} -> HTTP {e.code}: {msg}")
            except urllib.error.URLError as e:
                fail(f"cannot reach {API}: {e.reason}")

    def query(self, obj, expression):
        return self.call("POST", f"{obj}/query", {"QueryFilter": {"expression": expression}}).get("result", [])


def eq(prop, val):
    return {"operator": "EQUALS", "property": prop, "argument": [val]}


def find_or_create_folder(api, name, parent_id):
    """Only a folder directly under parent_id, or directly under the account root when no parent is given.
    A same-named folder deeper in the account (for example another team's) is never used."""
    for f in api.query("Folder", eq("name", name)):
        if f.get("deleted"):
            continue
        top_level = f.get("fullPath", "").count("/") == 1   # "<root>/<name>"
        if (f.get("parentId") == parent_id) if parent_id else top_level:
            print(f"folder: using existing '{f.get('fullPath', name)}' ({f['id']})")
            return f["id"]
    body = {"name": name, **({"parentId": parent_id} if parent_id else {})}
    f = api.call("POST", "Folder", body)
    print(f"folder: created '{f.get('fullPath', name)}' ({f['id']})")
    return f["id"]


def existing_ids(api, folder_id):
    rows = api.query("ComponentMetadata", {"operator": "and", "nestedExpression": [
        eq("folderId", folder_id), eq("currentVersion", "true"), eq("deleted", "false")]})
    return {r["name"]: r["componentId"] for r in rows}


def main():
    ap = argparse.ArgumentParser(description="Import the call-to-spec Boomi pack (see docs/boomi.md).")
    ap.add_argument("--dry-run", action="store_true", help="no network: validate the pack and print what would be created")
    ap.add_argument("--folder", default=None, help='folder name (default from manifest: "Call-to-Spec")')
    ap.add_argument("--folder-id", default=None, help="use this existing folder id instead of finding/creating by name")
    ap.add_argument("--parent-folder-id", default=None, help="create the folder under this folder (default: account root)")
    ap.add_argument("--deploy", metavar="ENVIRONMENT_ID", default=None,
                    help="after import, package and deploy both processes to this environment")
    a = ap.parse_args()

    manifest, comps = load_pack()
    folder_name = a.folder or manifest["folder"]
    worker = os.environ.get("CTS_WORKER_URL", "").strip()
    if worker and not re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?", worker):
        fail("CTS_WORKER_URL must be the Worker origin, like https://call-to-spec-api.example.workers.dev (https, no path, no trailing slash)")

    if a.dry_run:
        need = [k for k in ("BOOMI_ACCOUNT_ID", "BOOMI_USERNAME", "BOOMI_API_TOKEN", "CTS_WORKER_URL") if not os.environ.get(k)]
        ids = {c["name"]: f"dry-run-{i:02d}" for i, c in enumerate(comps, 1)}
        for c in comps:
            render(c["xml"], ids, worker or "https://worker.example.invalid", "dry-run-folder")
        print(f"dry run: pack OK ({len(comps)} components, all XML valid, every reference resolves). No network calls made.")
        print(f"would use folder '{folder_name}'" + (f" (id {a.folder_id})" if a.folder_id else " (found by name, or created)"))
        for i, c in enumerate(comps, 1):
            kind = c["type"] + (f"/{c['subType']}" if c["subType"] else "")
            print(f"  {i}. create or update  {c['name']:<24} {kind:<22} {c['file']}")
        if a.deploy:
            print(f"would package + deploy {', '.join(PROCESSES)} to environment {a.deploy}"
                  + (" and set Worker Bearer (CTS_REVIEW_SECRET is set)" if os.environ.get("CTS_REVIEW_SECRET") else ""))
        if need:
            print("before the real run, set: " + ", ".join(need))
        return

    env = {k: os.environ.get(k, "").strip() for k in ("BOOMI_ACCOUNT_ID", "BOOMI_USERNAME", "BOOMI_API_TOKEN")}
    missing = [k for k, v in env.items() if not v] + ([] if worker else ["CTS_WORKER_URL"])
    if missing:
        fail("set these environment variables first: " + ", ".join(missing))
    api = Boomi(env["BOOMI_ACCOUNT_ID"], env["BOOMI_USERNAME"], env["BOOMI_API_TOKEN"])

    folder_id = a.folder_id or find_or_create_folder(api, folder_name, a.parent_folder_id)
    have = existing_ids(api, folder_id)
    ids = {}
    for c in comps:
        body = render(c["xml"], ids, worker, folder_id)
        if c["name"] in have:
            cid = have[c["name"]]
            body = body.replace("<bns:Component ", f'<bns:Component componentId="{cid}" ', 1)
            out, verb = api.call("POST", f"Component/{cid}", body, xml_body=True), "updated"
        else:
            out, verb = api.call("POST", "Component", body, xml_body=True), "created"
        m = re.search(r'componentId="([^"]+)"', out)
        if not m:
            fail(f"{c['name']}: unexpected response from Boomi")
        ids[c["name"]] = m.group(1)
        if c["name"] == SECRETS and BEARER_KEY not in out:
            fail(f"{SECRETS}: Boomi changed the property key of Worker Bearer, so the processes would not find it. "
                 "Please open an issue with your Boomi edition.")
        print(f"{verb:8} {c['name']:<24} {ids[c['name']]}")
    local = HERE / "ids.local.json"
    local.write_text(json.dumps({"account": env["BOOMI_ACCOUNT_ID"], "folderId": folder_id, "components": ids}, indent=1) + "\n")
    print(f"ids saved to {local.relative_to(HERE.parent)}")

    if not a.deploy:
        print("next: deploy both processes (docs/boomi.md step 3), or re-run with --deploy <environment-id>")
        return
    stamp = time.strftime("%Y%m%d.%H%M%S", time.gmtime())
    for p in PROCESSES:
        pkg = api.call("POST", "PackagedComponent", {"componentId": ids[p], "packageVersion": f"pack-{stamp}",
                                                       "notes": "call-to-spec Boomi pack (boomi/import.py)"})
        dep = api.call("POST", "DeployedPackage", {"packageId": pkg["packageId"], "environmentId": a.deploy,
                                                     "notes": "call-to-spec Boomi pack"})
        print(f"deployed {p:<24} package {pkg.get('packageVersion')} -> environment {a.deploy} (active={dep.get('active')})")
    secret = os.environ.get("CTS_REVIEW_SECRET", "").strip()
    if not secret:
        print("next: set the Worker Bearer environment extension (docs/boomi.md step 4)")
        return
    body = {"@type": "EnvironmentExtensions", "id": a.deploy, "environmentId": a.deploy, "partial": True,
            "processProperties": {"ProcessProperty": [{"id": ids[SECRETS], "name": SECRETS, "ProcessPropertyValue": [
                {"key": BEARER_KEY, "label": "Worker Bearer", "value": "Bearer " + secret, "encryptedValueSet": True,
                 "useDefault": False}]}]}}
    api.call("POST", f"EnvironmentExtensions/{a.deploy}", body)
    print("set Worker Bearer as an encrypted environment extension (value not printed)")


if __name__ == "__main__":
    main()
