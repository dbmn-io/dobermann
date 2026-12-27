# Queries in a setup file

A query is saved, and can be run again whenever the user likes. Each of its **views** is one endpoint in one environment, read as a table.

## 1. Say how each answer becomes a table

A query reads an endpoint through one of its `views`. Add one to every endpoint a query uses:

```json
{ "name": "Get stock", "method": "GET", "path": "/stock", "query": { "status": "{{status}}" },
  "views": [{ "name": "Items", "rows": "data.items", "columns": ["data.site", "data.items.sku", "data.items.qty", "data.items.uom"] }] }
```

- **`rows`** is the path of the list in the answer: one row for each record in it. `root` is one row for the whole answer.
- **`columns`** are whole paths from the top of the answer. A field above the list (`data.site`) is repeated on each of its rows.
- **In the query a column is called by the last part of its path:** `sku`, `qty`. If two would be the same, both are called by their whole path.
- Take the paths from a real answer or the API's documentation. Never guess one: a wrong path gives an empty column.
- A query reads what one call returns. If the endpoint answers a page at a time, tell the user, since a missing record may only be on another page.

## 2. Compare one endpoint in two to four places

```json
{ "name": "Stock: PROD and UAT",
  "compare": {
    "name": "Stock", "endpoint": "Get stock", "view": "Items",
    "runs": [
      { "environment": "WMS PROD", "variables": { "site": "SYD" }, "inputs": { "status": "active" } },
      { "environment": "WMS UAT", "variables": { "site": "SYD" }, "inputs": { "status": "active" } },
      { "environment": "WMS UAT", "variables": { "site": "MEL" }, "inputs": { "status": "active" } }
    ],
    "key": ["sku"],
    "columns": ["qty", { "column": "uom", "formula": "@uom | trim | upper" }]
  } }
```

- **The first run is the Baseline:** the others are compared with it.
- **`key`** finds the same record in every run. It must be unique in each: add a second column if one isn't enough.
- **`variables`** sets the environment's variables for that run only. Always give the ones that tell runs apart.
- **`inputs`** fills the endpoint's own `{{placeholders}}`, such as `status` above. Give every one.

## 3. Join, or compare different endpoints

```json
{ "name": "Units in both systems",
  "views": [
    { "name": "Stock", "endpoint": "Get stock", "view": "Items", "environment": "WMS UAT", "inputs": { "status": "active" } },
    { "name": "Products", "endpoint": "Get products", "view": "Products", "environment": "ERP UAT" },
    { "name": "Counted", "file": "count.csv" }
  ],
  "joins": [
    { "view": "Products", "kind": "compare", "on": [["Stock.sku", { "column": "Products.code", "formula": "@code | trim | upper" }]] },
    { "view": "Counted", "kind": "left", "on": [["Stock.sku", "Counted.sku"]] }
  ],
  "columns": [
    "Stock.sku",
    { "name": "unit", "compare": ["Stock.uom", { "column": "Products.unit", "formula": "@unit | lookup:uom erp wms" }] },
    "Counted.counted",
    "Short"
  ],
  "calculated": [{ "name": "Short", "formula": "@Stock.qty | subtract:@Counted.counted" }] }
```

- **Here `ERP UAT` and `Get products` are on another system:** each has its own `"system": "erp"`. A view's endpoint and environment must be on the same one.
- **Every view after the first has one join.** Its pairs are an earlier view's column, then its own.
- **`kind`** is `left` (keep every row so far), `inner` (only matches), `right`, `outer` (keep everything), or `compare` (keep everything and mark the differences; up to 4 views, each joined to the first).
- **`columns`** are `View.column`, in order. A compared column is `{ "name", "compare": [one for each compared view, the first view's first] }`. Left out, every column shows.
- **`file`** is a CSV or Excel file on the user's computer. Its rows are not in the setup file: they add it to the query after importing.
- A view's name is letters, digits and `_`, and not an SQL word such as `Order` or `Table`.
- A query's name is up to 30 characters.

## 4. Formulas

The steps are Argot's: read the Steps section of [argot.md](argot.md). A column's formula starts with its own name (`@uom | trim`). A calculated column names the view as well (`@Stock.qty | multiply:2`).

If the two systems use different codes, put `lookup` on one side, so that only real differences show. A code the table doesn't have is left as it is, and so shows as a difference.

## 5. What to tell the user

Say what each view runs and where, the key, and what counts as a difference. Say that you haven't run it. The results stay in their Dobermann: you see them only if they share them with you.
