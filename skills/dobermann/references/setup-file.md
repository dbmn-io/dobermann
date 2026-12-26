# A setup file: environments and endpoints in one import

A `.dbmn.zip` sets up someone's Dobermann in one go. You ask the questions, write a short `setup.json`, and `scripts/make_setup.py` turns it into the file. The user imports it.

## 1. Find out what you need

Use what the user has already given you first: a curl command, a Postman collection, an OpenAPI file, a URL, a JSON example. Then ask only for what is missing, all in one message:

- **The system:** a short name for the API, 1 to 16 lowercase letters and digits (`wms`, `erp2`).
- **The environments:** each one's name, its base URL, and what it is (development, UAT, production and so on).
- **Sign-in:** none, a token they paste, OAuth, or a Google service account. For an API key, which header it goes in.
- **The endpoints:** what each does, its method, its path, and for one that sends data, an example body.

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
      "headers": { "X-Site": "{{site}}" }, "variables": { "site": "SYD" }, "timezone": "Australia/Sydney" }
  ],
  "endpoints": [
    { "name": "Get items", "method": "GET", "path": "/items", "query": { "status": "{{status}}", "size": "100" } },
    { "name": "Create order", "method": "POST", "path": "/orders", "body": { "orderId": "{{orderId}}", "qty": "{{qty:number}}" } }
  ]
}
```

- **An endpoint is shared by every environment of its system.** Write it once, with the path that comes after the base URL. Don't make one per environment.
- **`type`** is `production`, `staging`, `uat`, `qa`, `development`, `sandbox`, `training`, `integration`, `performance` or `local`. Production is the one that makes Dobermann ask before it sends, so it must be right.
- **`signIn`** is `none`, `token`, `oauth` or `google`. Leave out an OAuth setting you don't know; the user fills it in. `flow` is `authorization_code_pkce` (the default), `authorization_code` or `client_credentials`.
- **An API key** is `"signIn": "none"` with a header that reads a variable, and the variable left empty: `"headers": { "X-API-Key": "{{apiKey}}" }, "variables": { "apiKey": "" }`.
- **`body`** is an Argot template: read [argot.md](argot.md) first. `path` and `query` take variables too: `/items/{{itemId}}`.
- Names must be unique. **Importing an environment or endpoint with a name the user already has replaces theirs,** so make names specific (`WMS DEV`, not `DEV`), and ask if they already use Dobermann for this system.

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

List the environments and endpoints in the file, what they still have to enter, and anything you assumed. Say you haven't called the API, so the addresses and paths are untested.

## What it can't set up

Lookup tables, queries, database (SQL) environments and saved column matches. The user makes those in Dobermann.
