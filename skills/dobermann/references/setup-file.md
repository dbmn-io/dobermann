# A setup file: a whole job in one import

A `.dbmn.zip` sets up someone's Dobermann in one go: environments, endpoints, lookup tables and queries. You ask the questions, write a short `setup.json`, and `scripts/make_setup.py` turns it into the file. The user imports it.

## 1. Find out what you need

Use what the user has already given you first: a curl command, a Postman collection, an OpenAPI file, a URL, a JSON example. Then ask only for what is missing, all in one message:

- **The system:** a short name for the API, 1 to 16 lowercase letters and digits (`wms`, `erp2`).
- **The environments:** each one's name, its base URL, and what it is (development, UAT, production and so on).
- **Sign-in:** none, a token they paste, OAuth, or a Google service account. For an API key, which header it goes in.
- **The endpoints:** what each does, its method, its path, and for one that sends data, an example body.
- **Lookup tables:** the codes and what each becomes, from their file or from them.
- **Queries:** what they want to see, where each side comes from, which fields identify a record, and an example answer from each endpoint. The field names are enough; one made-up record will do.

**Never ask for a password, token, key or client secret, and don't put one in the file,** even if the user pastes it to you. They enter it in Dobermann after importing. If they did paste one, don't repeat it: say you left it out, and that they may want to replace it since it is now in this chat.

Don't guess a URL, a path or whether something is production. Ask.

## 2. Write setup.json

```json
{
  "system": "wms",
  "environments": [
    { "name": "WMS DEV", "type": "development", "url": "https://dev.example.com/api", "signIn": "token" },
    { "name": "WMS PROD", "type": "production", "url": "https://wms.example.com/api", "signIn": "oauth",
      "oauth": { "authorizationUrl": "https://login.example.com/authorize", "tokenUrl": "https://login.example.com/token", "clientId": "dobermann", "scopes": ["orders"] },
      "headers": { "X-Site": "{{site}}" }, "variables": { "site": "SYD" }, "choices": { "site": { "SYD": "Sydney", "MEL": "Melbourne" } }, "timezone": "Australia/Sydney" }
  ],
  "endpoints": [
    { "name": "Get items", "method": "GET", "path": "/items", "query": { "status": "{{status}}", "size": "100" } },
    { "name": "Create order", "method": "POST", "path": "/orders", "body": { "orderId": "{{orderId}}", "qty": "{{qty:number}}", "uom": "{{uom | lookup:uom erp wms}}" } }
  ],
  "lookupTables": [
    { "name": "uom", "columns": ["erp", "wms"], "rows": [["EA", "EACH"], ["CTN", "CASE"]] },
    { "name": "carriers", "file": "carriers.csv" }
  ],
  "queries": []
}
```

- **`system`** is the API everything in the file belongs to. For a second API, such as an old system beside the new one, put its own `"system": "erp"` on each of its environments and endpoints.
- **An endpoint is shared by every environment of its system.** Write it once, with the path that comes after the base URL. Don't make one per environment.
- **`type`** is `production`, `staging`, `uat`, `qa`, `development`, `sandbox`, `training`, `integration`, `performance` or `local`. Production is the one that makes Dobermann ask before it sends, so it must be right.
- **`signIn`** is `none`, `token`, `oauth` or `google`. Leave out an OAuth setting you don't know; the user fills it in. `flow` is `authorization_code_pkce` (the default), `authorization_code` or `client_credentials`.
- **An API key** is `"signIn": "none"` with a header that reads a variable, and the variable left empty: `"headers": { "X-API-Key": "{{apiKey}}" }, "variables": { "apiKey": "" }`.
- **`body`** is an Argot template: read [argot.md](argot.md) first. `path` and `query` take variables too: `/items/{{itemId}}`.
- **`choices`** lists what a variable may be, with a label for each. Use it when one address serves several sites or organisations told apart by a header: make **one** environment with choices, not one for each.
- **`lookupTables`:** 1 to 5 columns, up to 10,000 rows, a name and column names with no spaces. Give `columns` and `rows`, or a CSV `file` beside `setup.json` whose first row is the column names. For a list of allowed values, one column is enough. Matching is exact, capitals included.
- **A code that isn't in the table** stops the row in a template. In a query it is left as it is.
- **`queries`** and an endpoint's **`views`**: read [queries.md](queries.md).
- Names must be unique. **Importing an environment or endpoint with a name the user already has replaces theirs,** so make names specific (`WMS DEV`, not `DEV`), and ask if they already use Dobermann for this system.

  A query with a name they already have is added beside it. A lookup table with a name they already have only gains the rows it lacks: where both have a code, theirs is kept.

A file may hold only some of these. A query must have its endpoints and environments in the same file.

## 3. Make the file

```
python3 <this skill's folder>/scripts/make_setup.py setup.json wms-setup.dbmn.zip
```

It checks everything and writes nothing if something is wrong: fix what it lists and run it again. Without Python, give the user `setup.json` and say what is missing; don't build the zip by hand.

## 4. Tell the user what to do

1. In Dobermann, open **Import / Export** in the Hub, choose **Import**, and drop the file on the page.
2. **Review** shows everything in it, and whether each is **New** or an **Update** of one they have. Nothing is saved until they click **Import**.
3. Open each environment the script lists and enter its sign-in or its empty variables.
4. Choose the development environment in the header, and try a GET first.

5. For a query, open it from **Reporting** in the Hub and click **Run query**. It asks first if any of it runs on production or could change data.

Importing lookup tables and queries needs a Dobermann newer than 0.5.5. If **Review** doesn't list them, the user needs to update.

List everything in the file, what they still have to enter, and anything you assumed. Say you haven't called the API, so the addresses and paths are untested.

## What it can't set up

Database (SQL) environments and saved column matches. The user makes those in Dobermann.
