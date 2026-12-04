#!/usr/bin/env python3
"""Static check of the Terraform for MTN Cloud, for machines where terraform itself cannot run.

1. Every .tf file parses as HCL.
2. Every mtncloud_* resource uses only arguments the provider documents (top level and the
   nested master/worker/autoscaling/rules/data_volume blocks), and sets every required one.
3. Every var.X used is declared, every local.X is defined.

Usage: python3 check_terraform.py <terraform dir> <provider repo checkout>
The checkout is https://github.com/ohismanuel/terraform-provider-mtncloud at the release that
versions.tf pins. The check refuses to run when the checkout's newest CHANGELOG release is not
the pinned one: checking against newer docs than the pinned release is how 0.4.x was once pinned
while buckets that only exist from 0.6.0 were "checked".
`terraform validate` in CI is still the final word.
"""
import re
import sys
from pathlib import Path

import hcl2

tf_dir, repo_dir = Path(sys.argv[1]), Path(sys.argv[2])
docs_dir = repo_dir / "docs" / "resources"
errors = []

# The docs must describe the release Terraform will install.
pin = re.search(r'source\s*=\s*"jose-henry/mtncloud"\s*\n\s*version\s*=\s*"~>\s*(\d+)\.(\d+)\.\d+"',
                (tf_dir / "versions.tf").read_text())
docs_release = re.search(r"^## (\d+)\.(\d+)\.\d+", (repo_dir / "CHANGELOG.md").read_text(), re.M)
if not pin or not docs_release:
    sys.exit("cannot read the provider pin in versions.tf (expected \"~> X.Y.Z\") or the release in CHANGELOG.md")
if pin.groups() != docs_release.groups():
    sys.exit(f"versions.tf pins {'.'.join(pin.groups())}.x but the docs are for {'.'.join(docs_release.groups())}.x: "
             f"check out the matching release of the provider repo")


def schema(resource: str):
    """Return (required, optional, nested) argument names from the provider's generated docs."""
    text = (docs_dir / f"{resource}.md").read_text()
    def names(section_text):
        return set(re.findall(r"^- `([a-z0-9_]+)`", section_text, re.M))
    top = text.split("<a id=")[0]
    req = names(top.split("### Required")[1].split("###")[0]) if "### Required" in top else set()
    opt = names(top.split("### Optional")[1].split("###")[0]) if "### Optional" in top else set()
    nested = {}
    for m in re.finditer(r"### Nested Schema for `([a-z0-9_.]+)`(.*?)(?=### Nested Schema|\Z)", text, re.S):
        block = m.group(1)
        body = m.group(2)
        n_req = names(body.split("Required:")[1].split("Optional:")[0]) if "Required:" in body else set()
        n_all = names(body.split("Read-Only:")[0])
        nested[block] = (n_req, n_all)
    return req, opt, nested


blocks = {}
for f in sorted(tf_dir.glob("*.tf")):
    try:
        blocks[f.name] = hcl2.loads(f.read_text())
    except Exception as exc:  # noqa: BLE001
        errors.append(f"{f.name}: does not parse: {exc}")

META = {"depends_on", "count", "for_each", "lifecycle", "provider", "timeouts", "dynamic"}
checked = 0
for fname, doc in blocks.items():
    for res in doc.get("resource", []):
        for rtype, instances in res.items():
            rtype = rtype.strip('"')
            if not rtype.startswith("mtncloud_"):
                continue
            short = rtype.removeprefix("mtncloud_")
            req, opt, nested = schema(short)
            for rname, body in instances.items():
                rname = rname.strip('"')
                checked += 1
                body = {k: v for k, v in body.items() if not k.startswith("__")}
                keys = set(body) - META
                # dynamic "x" blocks count as argument x
                for dyn in body.get("dynamic", []):
                    keys |= {k.strip('"') for k in dyn}
                unknown = keys - req - opt
                missing = req - keys
                for k in sorted(unknown):
                    errors.append(f"{fname}: {rtype}.{rname}: unknown argument `{k}`")
                for k in sorted(missing):
                    errors.append(f"{fname}: {rtype}.{rname}: missing required argument `{k}`")
                for block_name, value in body.items():
                    if block_name not in nested:
                        continue
                    n_req, n_all = nested[block_name]
                    items = value if isinstance(value, list) else [value]
                    for item in items:
                        if not isinstance(item, dict):
                            continue
                        item = {k: v for k, v in item.items() if not k.startswith("__")}
                        for k in set(item) - n_all:
                            errors.append(f"{fname}: {rtype}.{rname}.{block_name}: unknown argument `{k}`")
                        for k in n_req - set(item):
                            errors.append(f"{fname}: {rtype}.{rname}.{block_name}: missing `{k}`")

all_text = "\n".join(f.read_text() for f in tf_dir.glob("*.tf"))
declared = set(re.findall(r'variable\s+"([a-z0-9_]+)"', all_text))
used = set(re.findall(r"\bvar\.([a-z0-9_]+)", all_text))
for v in sorted(used - declared):
    errors.append(f"variable `{v}` is used but not declared")
locals_defined = set()
for doc in blocks.values():
    for loc in doc.get("locals", []):
        locals_defined |= {k for k in loc if not k.startswith("__")}
for l in sorted(set(re.findall(r"\blocal\.([a-z0-9_]+)", all_text)) - locals_defined):
    errors.append(f"local `{l}` is used but not defined")

if errors:
    print("\n".join(f"FAIL  {e}" for e in errors))
    sys.exit(1)
print(f"PASS  terraform: {len(blocks)} files parse, {checked} MTN resources match the provider schema, "
      f"{len(declared)} variables and {len(locals_defined)} locals all resolve")
