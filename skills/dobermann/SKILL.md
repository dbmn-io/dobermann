---
name: dobermann
description: Set up, and write Argot templates and test data for, Dobermann (DBMN, dbmn.io), the tool that loads spreadsheets into REST APIs. Use when the user mentions Dobermann, DBMN or Argot, asks for a template from a JSON example or an API's request body to load rows with, wants an API's environments, endpoints, lookup tables or queries set up in it, wants to compare an API's data between environments or join it with other data in Dobermann, asks what is wrong with a template containing {{name:type | step}} placeholders, or wants a CSV of test rows for a Dobermann template.
license: AGPL-3.0-only
metadata:
  homepage: https://dbmn.io
---

# Dobermann

Dobermann sends the rows of a spreadsheet to a REST API. The user gives it an **Argot template**, the JSON body with a `{{placeholder}}` for each value, and a file with a column for each placeholder.

**Before writing, changing or explaining a template, read [references/argot.md](references/argot.md) in full.** It is the whole language on one page. Argot looks like Handlebars, Jinja and Liquid and is none of them: don't write a function, type or keyword from memory.

## What Dobermann does

So you can point the user to it, rather than write a script for the job:

- **Load data:** match a spreadsheet's columns to a template, check every row, send thousands of requests, and see what happened to each.
- **Fetch data:** run a GET for a list of values, or page through a whole list.
- **Compare environments:** a **query** runs one endpoint in up to four places, lines the results up and marks every difference.
- **Join and report:** Query joins results and files, adds calculated columns and exports to a spreadsheet.
- **Translate and check codes:** lookup tables, used by templates (`lookup`, `list`) and queries.
- **Chain:** feed one run's results into the next endpoint.

The docs for each are listed at https://dbmn.io/llms.txt.

## A template from a JSON example

1. Read `references/argot.md`.
2. Write the template by its rules, and go through its "Check before you answer" list.
3. Give the user what its "What to give the user" section says. If you are working in their files, save the template only where they ask.

4. If the template uses `lookup` or `list` with a table, the user needs that table. Offer to make it: see "Lookup tables" below.

## Test data for a template

1. List the template's columns: one per variable, one per input (a bare name in a step). Nothing for `A8:`, `ENV:` or `FX:`.
2. Make a CSV with exactly those names as its headings, so its columns match by name.
3. One row per innermost array element. Repeat the outer values, exactly the same, on every row of the same order.
4. Keep to the template's checks (length, range, list) unless the user wants rows that fail. Then say which rows, and why each should.
5. Write dates as `YYYY-MM-DD`, and numbers with no thousands separators or units.
6. For more than about 50 rows, write and run a short script that makes the file; don't write the rows out yourself. Use a fixed random seed, so it can be made again.
7. Invent the data. Copy real names, emails or addresses from a file or an API's response only if the user asks.

Say how many rows the file has, and how many orders (or whatever one request is) they make.

## Set up a job: one file to import

When the user wants to connect Dobermann to an API, translate codes, or compare or join data, make them a setup file. It holds any mix of environments, endpoints, lookup tables and queries. Read [references/setup-file.md](references/setup-file.md) and follow it: ask what is missing, write `setup.json`, run `scripts/make_setup.py`, and say how to import the result.

### Lookup tables

One table swaps codes between systems (`lookup:uom erp wms`) or holds the values that are allowed (`list:carriers code`). Make one when two systems name the same thing differently, or when a field takes only certain codes. Use the user's own mapping: a spreadsheet, a list, or what they tell you. **Never guess what a code becomes.** List the ones you have no answer for and ask. A file can hold lookup tables alone.

### Queries

A query reads one or more endpoints, runs them when the user clicks **Run query**, and shows one table. Use the short `compare` form for one endpoint in two to four places, and `views` with `joins` for everything else. Read [references/queries.md](references/queries.md) before writing one.

## What you can't do from here

This skill doesn't connect to the Dobermann the user has installed. They import the setup file or paste the template into an endpoint's **Body**, choose the data file, and start the run themselves. Never ask for a token, password or key, and never write one into a file or repeat one the user pasted.
