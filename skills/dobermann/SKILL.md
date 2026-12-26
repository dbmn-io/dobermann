---
name: dobermann
description: Write Argot templates and test data for Dobermann (DBMN, dbmn.io), the tool that loads spreadsheets into REST APIs. Use when the user mentions Dobermann, DBMN or Argot, asks for a template from a JSON example or an API's request body to load rows with, asks what is wrong with a template containing {{name:type | step}} placeholders, or wants a CSV of test rows for a Dobermann template.
license: AGPL-3.0-only
metadata:
  homepage: https://dbmn.io
---

# Dobermann

Dobermann sends the rows of a spreadsheet to a REST API. The user gives it an **Argot template**, the JSON body with a `{{placeholder}}` for each value, and a file with a column for each placeholder.

**Before writing, changing or explaining a template, read [references/argot.md](references/argot.md) in full.** It is the whole language on one page. Argot looks like Handlebars, Jinja and Liquid and is none of them: don't write a function, type or keyword from memory.

## A template from a JSON example

1. Read `references/argot.md`.
2. Write the template by its rules, and go through its "Check before you answer" list.
3. Give the user what its "What to give the user" section says. If you are working in their files, save the template only where they ask.

## Test data for a template

1. List the template's columns: one per variable, one per input (a bare name in a step). Nothing for `A8:`, `ENV:` or `FX:`.
2. Make a CSV with exactly those names as its headings, so its columns match by name.
3. One row per innermost array element. Repeat the outer values, exactly the same, on every row of the same order.
4. Keep to the template's checks (length, range, list) unless the user wants rows that fail. Then say which rows, and why each should.
5. Write dates as `YYYY-MM-DD`, and numbers with no thousands separators or units.
6. For more than about 50 rows, write and run a short script that makes the file; don't write the rows out yourself. Use a fixed random seed, so it can be made again.
7. Invent the data. Copy real names, emails or addresses from a file or an API's response only if the user asks.

Say how many rows the file has, and how many orders (or whatever one request is) they make.

## What you can't do from here

This skill doesn't connect to the Dobermann the user has installed. They paste the template into an endpoint's **Body**, choose the file, and start the run themselves. Never ask for their API addresses, tokens or passwords: a template needs none.
