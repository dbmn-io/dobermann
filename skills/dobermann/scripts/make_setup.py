#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Flexion Tech Pty Ltd
"""Make a Dobermann setup file (.dbmn.zip) from a short JSON description. See references/setup-file.md.

    python3 make_setup.py setup.json orders-setup.dbmn.zip

Checks everything first and writes nothing if something is wrong. Needs only Python 3.
"""
import datetime
import json
import re
import sys
import uuid
import zipfile

TYPES = ["production", "staging", "uat", "qa", "development", "sandbox", "training", "integration", "performance", "local"]
SIGN_IN = {"none": "none", "token": "jwt", "oauth": "oauth", "google": "google-service-account"}
FLOWS = ["authorization_code_pkce", "authorization_code", "client_credentials"]
METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"]
SECRET = re.compile(r"authorization|password|passwd|secret|token|api[-_]?key|private[-_]?key|credential", re.I)
PLACEHOLDER = re.compile(r"\{\{[^}]+\}\}")

problems = []


def known(what, item, keys):
    for key in item:
        if key not in keys:
            problems.append(f"{what}: '{key}' isn't a setting here (use {', '.join(keys)})")


def texts(what, item, key):
    """A name -> text map: headers, variables, query parameters."""
    value = item.get(key) or {}
    if not isinstance(value, dict):
        problems.append(f"{what}: {key} must be an object of names and values")
        return {}
    return {str(k): v if isinstance(v, str) else json.dumps(v) for k, v in value.items()}


def no_secrets(what, values):
    for name, value in values.items():
        rest = PLACEHOLDER.sub("", value).strip()
        if SECRET.search(name) and rest and rest.lower() not in ("bearer", "basic"):
            problems.append(f"{what}: '{name}' looks like a password or key. Leave its value out: use a variable with an empty value, which the user fills in after importing")


def unique(what, names):
    seen = set()
    for name in names:
        if name.strip().lower() in seen:
            problems.append(f"two {what} are called '{name}'")
        seen.add(name.strip().lower())


def environment(item, system):
    name = str(item.get("name") or "").strip()
    what = f"environment '{name}'"
    known(what, item, ["name", "type", "url", "signIn", "oauth", "headers", "variables", "timezone", "description"])
    if not name or len(name) > 50:
        problems.append(f"{what}: needs a name of up to 50 characters")
    kind = item.get("type")
    if kind not in TYPES:
        problems.append(f"{what}: type must be one of {', '.join(TYPES)}")
    elif re.search(r"\b(prod|prd|production|live)\b", name, re.I) and not re.search(r"pre|non", name, re.I) and kind != "production":
        problems.append(f"{what}: its name says production, so its type must be production")
    url = str(item.get("url") or "").strip().rstrip("/")
    if not re.match(r"^https?://[^/\s{}@]+(/\S*)?$", url):
        problems.append(f"{what}: url must start https:// or http://, with no variable or sign-in in the host")
    sign_in = item.get("signIn")
    if sign_in not in SIGN_IN:
        problems.append(f"{what}: signIn must be one of {', '.join(SIGN_IN)}")
    headers, variables = texts(what, item, "headers"), texts(what, item, "variables")
    no_secrets(what, headers)
    no_secrets(what, variables)
    out = {
        "id": f"env_{uuid.uuid4().hex[:12]}", "name": name, "description": str(item.get("description") or ""),
        "baseUrl": url, "isActive": False, "createdAt": int(datetime.datetime.now().timestamp() * 1000),
        "environmentType": kind, "authMethod": SIGN_IN.get(sign_in), "targetTimezone": item.get("timezone") or "UTC",
        "headers": {k: {"value": v, "enabled": True} for k, v in headers.items()},
        "variables": variables, "systemName": system,
    }
    oauth = item.get("oauth")
    if sign_in == "oauth":
        oauth = oauth or {}
        known(f"{what} oauth", oauth, ["authorizationUrl", "tokenUrl", "clientId", "scopes", "flow"])
        flow = oauth.get("flow", FLOWS[0])
        if flow not in FLOWS:
            problems.append(f"{what}: oauth flow must be one of {', '.join(FLOWS)}")
        out["oauthConfig"] = {
            "provider": "custom", "authorizationUrl": oauth.get("authorizationUrl", ""), "tokenUrl": oauth.get("tokenUrl", ""),
            "clientId": oauth.get("clientId", ""), "scopes": oauth.get("scopes") or [], "flowType": flow, "usePKCE": flow == FLOWS[0],
        }
    elif oauth:
        problems.append(f"{what}: has oauth settings, but signIn isn't oauth")
    if sign_in != "none":
        out["credentialsRedacted"] = True  # Import then names it as one to enter the sign-in for
    return out


def endpoint(item, system):
    name = str(item.get("name") or "").strip()
    what = f"endpoint '{name}'"
    known(what, item, ["name", "method", "path", "query", "headers", "body", "description", "tags"])
    if not name:
        problems.append(f"{what}: needs a name")
    method = str(item.get("method") or "").upper()
    if method not in METHODS:
        problems.append(f"{what}: method must be one of {', '.join(METHODS)}")
    path = str(item.get("path") or "").strip()
    if not path.startswith("/") or "?" in path:
        problems.append(f"{what}: path must start with / and hold no ?: put its parameters in query")
    query, headers = texts(what, item, "query"), texts(what, item, "headers")
    no_secrets(what, headers)
    no_secrets(what, query)
    out = {
        "id": f"endpoint_{uuid.uuid4().hex[:12]}", "name": name, "description": str(item.get("description") or ""),
        "path": path, "method": method, "headers": {k: {"value": v, "enabled": True} for k, v in headers.items()},
        "queryParams": {k: {"value": v, "enabled": True} for k, v in query.items()},
        "tags": item.get("tags") or [], "useEnvironmentHeaders": True, "systemName": system,
    }
    body = item.get("body")
    if body is not None:
        if isinstance(body, str):
            try:
                body = json.loads(body)
            except ValueError as e:
                problems.append(f"{what}: body isn't valid JSON ({e})")
        out["body"] = out["bodyWithComments"] = json.dumps(body, indent=2, ensure_ascii=False)
    return out


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    source, target = sys.argv[1:]
    if not target.endswith(".dbmn.zip"):
        sys.exit("The setup file's name must end .dbmn.zip")
    with open(source, encoding="utf-8") as f:
        setup = json.load(f)
    known("setup", setup, ["system", "environments", "endpoints"])
    system = str(setup.get("system") or "")
    if not re.match(r"^[a-z0-9]{1,16}$", system):
        problems.append("system must be 1 to 16 lowercase letters and digits, such as wms")
    environments = [environment(e, system) for e in setup.get("environments") or []]
    endpoints = [endpoint(e, system) for e in setup.get("endpoints") or []]
    # (the first environment in an empty Dobermann becomes the active one: never production)
    environments.sort(key=lambda e: e["environmentType"] == "production")
    unique("environments", [e["name"] for e in environments])
    unique("endpoints", [e["name"] for e in endpoints])
    if not environments and not endpoints:
        problems.append("nothing to set up: no environments and no endpoints")
    if problems:
        sys.exit("Nothing written. Fix these first:\n- " + "\n- ".join(problems))

    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    files = {
        "metadata.json": {"version": "1.0.0", "exportedAt": now, "exportedBy": "Dobermann skill", "dobermannVersion": "0.5.5", "warnings": []},
        "endpoints.json": {"version": "1.2.0", "folders": [], "endpoints": endpoints},
        "environments.json": {"version": "1.3.0", "folders": [], "environments": environments},
        "folders.json": {"version": "1.0.0", "endpoints": {"folders": []}, "environments": {"folders": []}},
    }
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for name, content in files.items():
            z.writestr(name, json.dumps(content, indent=2, ensure_ascii=False))
    print(f"{target}: {len(environments)} environments, {len(endpoints)} endpoints, on the System '{system}'")
    for e in environments:
        blank = [v for v, value in e["variables"].items() if value == ""]
        todo = ([] if e["authMethod"] == "none" else ["sign-in"]) + [f"variable {v}" for v in blank]
        print(f"- {e['name']} ({e['environmentType']}) {e['baseUrl']}" + (f": the user enters {', '.join(todo)}" if todo else ""))
    for e in endpoints:
        print(f"- {e['name']}: {e['method']} {e['path']}")


main()
