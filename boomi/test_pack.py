#!/usr/bin/env python3
"""Offline tests for the Boomi pack (standard library only): python3 -m unittest boomi/test_pack.py"""
import io, json, os, re, subprocess, sys, unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import importlib.util  # noqa: E402
spec = importlib.util.spec_from_file_location("pack_import", HERE / "import.py")
imp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(imp)

UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


class FakeBoomi:
    """Records calls; answers like the Platform API for the calls import.py makes."""
    def __init__(self, existing=None, folders=None, drop_key=False):
        self.calls, self.n, self.existing, self.folders, self.drop_key = [], 0, existing or {}, folders or [], drop_key

    query = imp.Boomi.query

    def call(self, method, path, body=None, xml_body=False):
        self.calls.append((method, path, body))
        if path == "Folder/query":
            return {"result": self.folders}
        if path == "Folder":
            return {"id": "FOLDER1", "fullPath": "Acme/Call-to-Spec"}
        if path == "ComponentMetadata/query":
            return {"result": [{"name": k, "componentId": v} for k, v in self.existing.items()]}
        if path.startswith("Component"):
            m = re.search(r'componentId="([^"]+)"', body)
            if m:
                return body
            self.n += 1
            if self.drop_key:
                body = body.replace(imp.BEARER_KEY, "changed-key")
            return body.replace("<bns:Component ", f'<bns:Component componentId="new-{self.n}" ', 1)
        if path == "PackagedComponent":
            return {"packageId": "pkg-" + body["componentId"], "packageVersion": body["packageVersion"]}
        if path == "DeployedPackage":
            return {"active": True}
        if path.startswith("EnvironmentExtensions/"):
            return {}
        raise AssertionError(f"unexpected call {method} {path}")


def run_main(argv, env, fake):
    with mock.patch.object(sys, "argv", ["import.py", *argv]), mock.patch.dict(os.environ, env, clear=True), \
         mock.patch.object(imp, "Boomi", lambda *a: fake), mock.patch.object(imp, "HERE", HERE), \
         mock.patch.object(Path, "write_text", lambda self, t: None):
        buf = io.StringIO()
        with redirect_stdout(buf):
            imp.main()
        return buf.getvalue()


ENV = {"BOOMI_ACCOUNT_ID": "acme-AB12CD", "BOOMI_USERNAME": "me@example.com", "BOOMI_API_TOKEN": "t",
       "CTS_WORKER_URL": "https://cts.example.com"}


class Pack(unittest.TestCase):
    def test_dry_run_cli(self):
        r = subprocess.run([sys.executable, str(HERE / "import.py"), "--dry-run"], capture_output=True, text=True, env={"PATH": os.environ.get("PATH", "")})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("pack OK (8 components", r.stdout)

    def test_xml_is_generic(self):
        for f in sorted((HERE / "components").glob("*.xml")):
            t = f.read_text()
            self.assertEqual([u for u in UUID.findall(t) if u != imp.BEARER_KEY], [], f.name)
            for bad in ("workers.dev", "folderId=", "createdBy", "branchId", "@"):
                if bad == "@":
                    self.assertIsNone(re.search(r"[\w.-]+@[\w-]+\.[a-z]{2,}", t), f.name)
                else:
                    self.assertNotIn(bad, t, f.name)

    def test_secret_has_no_default(self):
        t = (HERE / "components/02-cts-call-secrets.xml").read_text()
        self.assertIn("<type>password</type><defaultValue/>", t)
        self.assertIn(imp.BEARER_KEY, t)

    def test_import_creates_in_order_and_resolves_references(self):
        fake = FakeBoomi()
        out = run_main([], ENV, fake)
        posts = [(p, b) for m, p, b in fake.calls if p == "Component"]
        self.assertEqual(len(posts), 8)
        names = [re.search(r'name="([^"]+)"', b).group(1) for _, b in posts]
        self.assertEqual(names[0], "CTS Gateway")
        for _, b in posts:
            self.assertNotIn("{{", b)
            self.assertIn('folderId="FOLDER1"', b)
        self.assertIn('url="https://cts.example.com"', posts[0][1])
        ingest = posts[names.index("CTS Call Ingest")][1]
        for ref in ("new-1", "new-2", "new-3", "new-4"):  # gateway, secrets, listener, ingest op
            self.assertIn(f'"{ref}"', ingest)
        self.assertIn("created  CTS Build Kickoff", out)

    def test_rerun_updates_existing(self):
        fake = FakeBoomi(existing={"CTS Gateway": "gw-1"})
        run_main(["--folder-id", "F9"], ENV, fake)
        self.assertIn(("POST", "Component/gw-1"), [(m, p) for m, p, _ in fake.calls])
        self.assertNotIn("Folder", [p for _, p, _ in fake.calls])

    def test_deploy_and_bearer(self):
        fake = FakeBoomi()
        out = run_main(["--deploy", "env-1"], {**ENV, "CTS_REVIEW_SECRET": "s3cret"}, fake)
        self.assertEqual(len([1 for _, p, _ in fake.calls if p == "DeployedPackage"]), 2)
        ext = [b for _, p, b in fake.calls if p == "EnvironmentExtensions/env-1"][0]
        v = ext["processProperties"]["ProcessProperty"][0]["ProcessPropertyValue"][0]
        self.assertEqual((v["key"], v["value"], v["encryptedValueSet"]), (imp.BEARER_KEY, "Bearer s3cret", True))
        self.assertNotIn("s3cret", out)

    def test_folder_only_top_level_or_given_parent(self):
        nested = {"id": "NESTED", "fullPath": "Acme/Other team/Call-to-Spec", "parentId": "OT"}
        top = {"id": "TOP", "fullPath": "Acme/Call-to-Spec", "parentId": "ROOT"}
        fake = FakeBoomi(folders=[nested])
        run_main([], ENV, fake)
        self.assertIn(("POST", "Folder"), [(m, p) for m, p, _ in fake.calls])  # nested one ignored -> new top-level folder
        fake = FakeBoomi(folders=[nested, top])
        run_main([], ENV, fake)
        self.assertNotIn(("POST", "Folder"), [(m, p) for m, p, _ in fake.calls])
        self.assertIn('folderId="TOP"', [b for _, p, b in fake.calls if p == "Component"][0])
        fake = FakeBoomi(folders=[nested, top])
        run_main(["--parent-folder-id", "OT"], ENV, fake)
        self.assertIn('folderId="NESTED"', [b for _, p, b in fake.calls if p == "Component"][0])

    def test_bad_worker_url_rejected(self):
        for bad in ("http://cts.example.com", "https://cts.example.com/", "https://cts.example.com/api", "cts.example.com"):
            fake = FakeBoomi()
            with self.assertRaises(SystemExit):
                run_main([], {**ENV, "CTS_WORKER_URL": bad}, fake)
            self.assertEqual(fake.calls, [])

    def test_changed_property_key_stops(self):
        fake = FakeBoomi(drop_key=True)
        with self.assertRaises(SystemExit):
            run_main([], ENV, fake)
        self.assertEqual(len([1 for _, p, _ in fake.calls if p == "Component"]), 2)  # gateway, then secrets -> stop

    def test_missing_env_fails_before_network(self):
        fake = FakeBoomi()
        with self.assertRaises(SystemExit):
            run_main([], {"CTS_WORKER_URL": "https://cts.example.com"}, fake)
        self.assertEqual(fake.calls, [])


if __name__ == "__main__":
    unittest.main()
