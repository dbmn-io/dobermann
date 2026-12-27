#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Flexion Tech Pty Ltd
"""Make a Dobermann setup file (.dbmn.zip) from a short JSON description. See references/setup-file.md.

    python3 make_setup.py setup.json orders-setup.dbmn.zip

Checks everything first and writes nothing if something is wrong. Needs only Python 3.
"""
import csv
import datetime
import json
import os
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

RUNS = ["BL", "C1", "C2", "C3"]
JOINS = ["compare", "inner", "left", "right", "outer"]
SQL_WORDS = set("all and as by case check column create cross date default delete desc distinct drop else end exists from full group having in index inner insert into is join key left like limit not null of offset on or order outer primary query references right row rows select set table then to transaction union unique update using values view when where window with without".split())
USES_TABLE = re.compile(r"\b(?:list|lookup)\s*:\s*(?:\"([^\"]+)\"|([^\s'|}\"]+))", re.I)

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


def system_of(what, item, system):
    """The System an item is on: its own, else the file's."""
    name = str(item.get("system") or system)
    if not re.match(r"^[a-z0-9]{1,16}$", name):
        problems.append(f"{what}: system must be 1 to 16 lowercase letters and digits, such as wms")
    return name


def unique(what, names):
    seen = set()
    for name in names:
        if name.strip().lower() in seen:
            problems.append(f"two {what} are called '{name}'")
        seen.add(name.strip().lower())


def environment(item, system):
    name = str(item.get("name") or "").strip()
    what = f"environment '{name}'"
    known(what, item, ["name", "type", "url", "signIn", "oauth", "headers", "variables", "choices", "timezone", "description", "system"])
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
        "variables": variables, "systemName": system_of(what, item, system),
    }
    choices = item.get("choices") or {}
    for variable, labels in choices.items():
        if variable not in variables or not isinstance(labels, dict) or variables[variable] not in labels:
            problems.append(f"{what}: choices for '{variable}' must be an object of value and label, holding the variable's own value")
    if choices:
        out["variableSettings"] = {v: {"showInHeader": True, "options": list(labels), "labels": labels} for v, labels in choices.items() if isinstance(labels, dict)}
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
    known(what, item, ["name", "method", "path", "query", "headers", "body", "views", "description", "tags", "system"])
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
        "tags": item.get("tags") or [], "useEnvironmentHeaders": True, "systemName": system_of(what, item, system),
    }
    body = item.get("body")
    if body is not None:
        if isinstance(body, str):
            try:
                body = json.loads(body)
            except ValueError as e:
                problems.append(f"{what}: body isn't valid JSON ({e})")
        out["body"] = out["bodyWithComments"] = json.dumps(body, indent=2, ensure_ascii=False)
    views = [response_view(what, v) for v in item.get("views") or []]
    if views:
        unique(f"views of {what}", [v["name"] for v in views])
        out["consoleViews"] = {"success": {"activeView": views[0]["name"], "views": views}, "errors": {"activeView": "", "views": []}}
    return out


def response_view(where, item):
    """How an answer becomes a table: the list its rows come from, and a column for each path."""
    name = str(item.get("name") or "").strip()
    what = f"{where}, view '{name}'"
    known(what, item, ["name", "rows", "columns"])
    rows, columns = str(item.get("rows") or ""), item.get("columns") or []
    if not name:
        problems.append(f"{what}: needs a name")
    if not rows:
        problems.append(f"{what}: rows is the path of the list in the answer, such as data.items, or root for one row an answer")
    if not columns or not all(isinstance(c, str) and c for c in columns) or len(set(columns)) != len(columns):
        problems.append(f"{what}: columns must be a list of different paths")
        columns = []
    inside = lambda c: rows == "root" or c.startswith(rows + ".")
    if columns and not any(inside(c) for c in columns):
        problems.append(f"{what}: write each column's whole path from the top of the answer, such as {rows}.{columns[0]}")
    return {"name": name, "rowBasis": rows, "isAutoGenerated": False, "columns": [{"id": c, "source": "current" if inside(c) else "ancestor"} for c in columns]}


def headings(view):
    """A view's columns as a query names them: the last part of the path, or all of it when two would be the same."""
    ids = [c["id"] for c in view["columns"]]
    last = [i.split(".")[-1] for i in ids]
    return [i if last.count(n) > 1 else n for i, n in zip(ids, last)]


def lookup_table(item, folder):
    name = str(item.get("name") or "").strip()
    what = f"lookup table '{name}'"
    known(what, item, ["name", "columns", "rows", "file"])
    if not name or len(name) > 30:
        problems.append(f"{what}: needs a name of up to 30 characters")
    if re.search(r"[\s'\"|{}]", name):
        problems.append(f"{what}: use a name with no spaces or quotes, so a formula can write it as it is")
    columns, rows = item.get("columns") or [], item.get("rows") or []
    if item.get("file"):
        if columns or rows:
            problems.append(f"{what}: give a file, or columns and rows, not both")
        try:
            with open(os.path.join(folder, item["file"]), encoding="utf-8-sig", newline="") as f:
                table = [r for r in csv.reader(f) if any(c.strip() for c in r)]
            columns, rows = (table[0], table[1:]) if table else ([], [])
        except (OSError, UnicodeDecodeError, csv.Error) as e:
            problems.append(f"{what}: can't read its file ({e})")
    columns = [str(c).strip() for c in columns]
    if not 1 <= len(columns) <= 5:
        problems.append(f"{what}: needs 1 to 5 columns")
    for c in columns:
        if not c or len(c) > 20 or re.search(r"\s", c):
            problems.append(f"{what}: column '{c}' must be 1 to 20 characters with no spaces")
    unique(f"columns of {what}", columns)
    if len(rows) > 10000:
        problems.append(f"{what}: holds up to 10,000 rows")
    for i, row in enumerate(rows, 1):
        if not isinstance(row, list) or len(row) != len(columns):
            problems.append(f"{what}: row {i} must have {len(columns)} values, one a column")
            break
        if any(isinstance(v, (dict, list, bool)) for v in row):
            problems.append(f"{what}: row {i} must hold text or numbers")
            break
    ids = [f"c{n}" for n in range(1, len(columns) + 1)]
    return {
        "id": f"lkp-{uuid.uuid4().hex[:12]}", "name": name, "columns": [{"id": i, "name": c} for i, c in zip(ids, columns)],
        "rows": [{i: "" if v is None else str(v) for i, v in zip(ids, row)} for row in rows if isinstance(row, list)],
    }


def compare_views(what, compare):
    """The short form: one endpoint in two to four places. Gives the views, joins and columns of the long form."""
    known(f"{what} compare", compare, ["name", "endpoint", "view", "runs", "key", "columns"])
    runs, key = compare.get("runs") or [], compare.get("key") or []
    name = str(compare.get("name") or "")
    if not 2 <= len(runs) <= 4:
        problems.append(f"{what}: a compare has 2 to 4 runs, the first the one the others are compared with")
    if not key:
        problems.append(f"{what}: a compare needs its key, the columns that find the same record in each run")
    views = []
    for i, run in enumerate(runs[:4]):
        known(f"{what} run {i + 1}", run, ["environment", "variables", "inputs"])
        views.append({**run, "name": name if i == 0 else f"{name}_{RUNS[i]}", "endpoint": compare.get("endpoint"), "view": compare.get("view")})
    names = [v["name"] for v in views]
    joins = [{"view": n, "kind": "compare", "on": [[f"{name}.{k}", f"{n}.{k}"] for k in key]} for n in names[1:]]
    columns = [f"{name}.{k}" for k in key]
    for c in compare.get("columns") or []:
        c = c if isinstance(c, dict) else {"column": c}
        known(f"{what} column", c, ["column", "formula"])
        formula = {"formula": c["formula"]} if c.get("formula") else {}
        columns.append({"name": c.get("column"), "compare": [{"column": f"{n}.{c.get('column')}", **formula} for n in names]})
    return views, joins, columns


def query(item, endpoints, environments):
    name = str(item.get("name") or "").strip()
    what = f"query '{name}'"
    known(what, item, ["name", "compare", "views", "joins", "columns", "calculated"])
    if not name or len(name) > 30:
        problems.append(f"{what}: needs a name of up to 30 characters")
    views, joins, columns = item.get("views") or [], item.get("joins") or [], item.get("columns") or []
    short = item.get("compare")
    if short:
        if views or joins or columns:
            problems.append(f"{what}: give compare, or views, joins and columns, not both")
        views, joins, columns = compare_views(what, short)
    if not views:
        problems.append(f"{what}: needs views, or a compare")
    unique(f"views of {what}", [str(v.get("name")) for v in views])
    sources, ids, held = [], {}, {}
    for i, v in enumerate(views):
        label = str(v.get("name") or "")
        here = f"{what}, view '{label}'"
        known(here, v, ["name", "endpoint", "view", "environment", "variables", "inputs", "file"])
        if not re.match(r"^[A-Za-z][A-Za-z0-9_]{0,31}$", label) or label.lower() in SQL_WORDS:
            problems.append(f"{here}: a view's name is letters, digits and _, a letter first, up to 32, and not an SQL word")
        source = {"id": f"v{i + 1}", "name": label, "endpointId": "", "endpointName": "", "view": "", "executionId": "", "isBatch": False, "environment": "", "executedAt": ""}
        ids[label], held[label] = source["id"], None
        sources.append(source)
        if v.get("file"):
            source["file"] = {"name": os.path.basename(str(v["file"]))}
            continue
        endpoint_ = next((e for e in endpoints if e["name"] == v.get("endpoint")), None)
        environment_ = next((e for e in environments if e["name"] == v.get("environment")), None)
        if not endpoint_ or not environment_:
            problems.append(f"{here}: its endpoint and environment must be ones in this setup, by name")
            continue
        if endpoint_["systemName"] != environment_["systemName"]:
            problems.append(f"{here}: endpoint '{endpoint_['name']}' is on the System '{endpoint_['systemName']}', but '{environment_['name']}' is on '{environment_['systemName']}'")
        shown = (endpoint_.get("consoleViews") or {}).get("success", {}).get("views", [])
        view = next((x for x in shown if x["name"] == v.get("view")), None)
        if not view:
            problems.append(f"{here}: view must name one of the views of endpoint '{endpoint_['name']}'")
            continue
        held[label] = headings(view)
        fetch = {"environmentId": environment_["id"]}
        for key, to in (("variables", "variables"), ("inputs", "values")):
            values = texts(here, v, key)
            for k in values:
                if SECRET.search(k):
                    problems.append(f"{here}: '{k}' looks like a password or key: it can't be in a query")
                elif key == "variables" and k not in environment_["variables"]:
                    problems.append(f"{here}: environment '{environment_['name']}' has no variable '{k}'")
            if values:
                fetch[to] = values
        source.update({"endpointId": endpoint_["id"], "endpointName": endpoint_["name"], "request": f"{endpoint_['method']} {endpoint_['path']}", "view": view["name"], "environment": environment_["name"], "fetch": fetch})
        if short and i:
            source.update({"runOf": "v1", "run": RUNS[i]})

    calculated = [{"name": str(c.get("name") or ""), "chain": str(c.get("formula") or "")} for c in item.get("calculated") or []]
    for c in calculated:
        if not c["name"] or not c["chain"]:
            problems.append(f"{what}: a calculated column needs a name and a formula")

    def column(ref):
        """'Stock.sku', or { column, formula }: a view's column; a bare name is a calculated one."""
        ref = ref if isinstance(ref, dict) else {"column": ref}
        known(f"{what} column", ref, ["column", "formula"])
        text = str(ref.get("column") or "")
        view, _, col = text.partition(".")
        if not col and text in [c["name"] for c in calculated]:
            return {"view": "", "column": text}
        if view not in ids or not col:
            problems.append(f"{what}: column '{text}' must be written View.column, with a view of this query")
        elif held[view] is not None and col not in held[view]:
            problems.append(f"{what}: view '{view}' has no column '{col}' (it has {', '.join(held[view])})")
        out = {"view": ids.get(view, ""), "column": col}
        if ref.get("formula"):
            out["chain"] = str(ref["formula"])
        return out

    made = []
    names = list(ids)
    for n in names[1:]:
        if sum(1 for j in joins if j.get("view") == n) != 1:
            problems.append(f"{what}: view '{n}' needs one join (every view after the first has one)")
    for j in joins:
        known(f"{what} join", j, ["view", "kind", "on"])
        if j.get("kind") not in JOINS:
            problems.append(f"{what}: a join's kind must be one of {', '.join(JOINS)}")
        pairs = j.get("on") or []
        if not pairs or not all(isinstance(p, list) and len(p) == 2 for p in pairs):
            problems.append(f"{what}: a join's on is a list of pairs, such as [[\"Stock.sku\", \"Products.sku\"]]")
            continue
        on = [{"left": {"parts": [column(a)]}, "right": {"parts": [column(b)]}} for a, b in pairs]
        if j.get("view") not in ids or any(p["right"]["parts"][0]["view"] != ids[j["view"]] for p in on):
            problems.append(f"{what}: the second column of each pair must be the joining view's")
        made.append({"view": ids.get(j.get("view"), ""), "kind": j.get("kind"), "on": on})
    if sum(1 for j in made if j["kind"] == "compare") > 3:
        problems.append(f"{what}: compares up to 4 views")

    select = []
    for c in columns:
        if isinstance(c, dict) and "compare" in c:
            known(f"{what} column", c, ["name", "compare"])
            select += [{**column(side), "group": str(c.get("name") or "")} for side in c["compare"]]
            if not c.get("name"):
                problems.append(f"{what}: a compared column needs a name")
        else:
            select.append(column(c))
    out = {"name": name, "sources": sources, "joins": made}
    if select:
        # (calculated columns not placed come last)
        placed = [c["column"] for c in select if not c["view"]]
        out["select"] = select + [{"view": "", "column": c["name"]} for c in calculated if c["name"] not in placed]
    if calculated:
        out["calc"] = calculated
    return out


def tables_named(value):
    """The lookup tables a template or a formula names."""
    return {(a or b).lower() for a, b in USES_TABLE.findall(json.dumps(value, ensure_ascii=False).replace('\\"', '"'))}


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    source, target = sys.argv[1:]
    if not target.endswith(".dbmn.zip"):
        sys.exit("The setup file's name must end .dbmn.zip")
    with open(source, encoding="utf-8") as f:
        setup = json.load(f)
    known("setup", setup, ["system", "environments", "endpoints", "lookupTables", "queries"])
    system = str(setup.get("system") or "")
    environments = [environment(e, system) for e in setup.get("environments") or []]
    endpoints = [endpoint(e, system) for e in setup.get("endpoints") or []]
    lookups = [lookup_table(t, os.path.dirname(os.path.abspath(source))) for t in setup.get("lookupTables") or []]
    queries = [query(q, endpoints, environments) for q in setup.get("queries") or []]
    unique("lookup tables", [t["name"] for t in lookups])
    unique("queries", [q["name"] for q in queries])
    # (the first environment in an empty Dobermann becomes the active one: never production)
    environments.sort(key=lambda e: e["environmentType"] == "production")
    unique("environments", [e["name"] for e in environments])
    unique("endpoints", [e["name"] for e in endpoints])
    if not environments and not endpoints and not lookups:
        problems.append("nothing to set up: no environments, endpoints or lookup tables")
    if problems:
        sys.exit("Nothing written. Fix these first:\n- " + "\n- ".join(dict.fromkeys(problems)))

    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    files = {
        "metadata.json": {"version": "1.0.0", "exportedAt": now, "exportedBy": "Dobermann skill", "dobermannVersion": "0.5.5", "warnings": []},
        "endpoints.json": {"version": "1.2.0", "folders": [], "endpoints": endpoints},
        "environments.json": {"version": "1.3.0", "folders": [], "environments": environments},
        "folders.json": {"version": "1.0.0", "endpoints": {"folders": []}, "environments": {"folders": []}},
    }
    if queries:
        files["queries.json"] = {"version": "1.0.0", "queries": [{"kind": "dbmn.query", "version": 1, "copiedAt": now, "query": q} for q in queries]}
    if lookups:
        files["lookup-tables.json"] = {"version": "1.0.0", "tables": lookups}
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for name, content in files.items():
            z.writestr(name, json.dumps(content, indent=2, ensure_ascii=False))
    print(f"{target}: {len(environments)} environments, {len(endpoints)} endpoints, {len(lookups)} lookup tables, {len(queries)} queries")
    for e in environments:
        blank = [v for v, value in e["variables"].items() if value == ""]
        todo = ([] if e["authMethod"] == "none" else ["sign-in"]) + [f"variable {v}" for v in blank]
        print(f"- {e['name']} ({e['environmentType']}, System {e['systemName']}) {e['baseUrl']}" + (f": the user enters {', '.join(todo)}" if todo else ""))
    for e in endpoints:
        print(f"- {e['name']}: {e['method']} {e['path']}")
    for t in lookups:
        print(f"- lookup table {t['name']}: {', '.join(c['name'] for c in t['columns'])}, {len(t['rows'])} rows")
    for q in queries:
        print(f"- query {q['name']}: {', '.join(v['name'] + (' in ' + v['environment'] if v['environment'] else ' from ' + v['file']['name'] if v.get('file') else '') for v in q['sources'])}")
    missing = tables_named([endpoints, queries]) - {t["name"].lower() for t in lookups}
    if missing:
        print(f"Not in this file, so the user must have them already: lookup table {', '.join(sorted(missing))}")


main()
