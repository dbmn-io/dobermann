# Writing Argot templates: instructions for AI assistants

Argot is the template language of Dobermann (DBMN, https://dbmn.io), a tool that sends rows of a spreadsheet to a REST API. An Argot template is the JSON body of a request with a `{{...}}` where each value goes. This file is all you need to turn a JSON example into a template. It is written for AI assistants; people have https://dbmn.io/docs/argot-templates/.

Use only what is on this page. Argot is not Handlebars, Jinja or Liquid: a function, type or keyword that is not listed here does not exist.

## What to give the user

1. The template, as one JSON code block, ready to paste into an endpoint's **Body**.
2. The columns their file needs: one per variable, plus one per input (see "Calculated values").
3. Anything you assumed, and anything Argot can't do (see "What Argot can't do"). Keep it short.

Don't invent rules the user didn't ask for: no length limits, `upper` or `>0` unless they said so. Suggest them after the template instead.

## The rules

1. `"Key": "{{name:type extras flags | step | step}}"`. Always inside double quotes, numbers and booleans too: Dobermann removes the quotes when it sends them.
2. Types: `string` `number` `boolean` `date` `datetime`. No others (`integer` is `number int`).
3. Extras and flags come after the type, separated by spaces. Steps come after a pipe, and run left to right.
4. Text in a step goes in single quotes: `if:blank 'EA'`.
5. A name is letters, digits and underscores, starting with a letter. The same name used twice is the same value, so when one key appears at two levels with different values, name them apart: `LineQuantity`, `ShipmentQuantity`.
6. Fixed values stay as they are: `"Type": "STANDARD"`. Fixed text can sit beside a variable: `"PO-{{number}}"`.

## Arrays: write one element

There is no loop syntax. Write each array with ONE element, and Dobermann repeats it, one flat row of the file per innermost element. If the example JSON shows several elements, keep one.

```json
{
  "OrderId": "{{OrderId}}",
  "Supplier": "{{Supplier}}",
  "Lines": [
    {
      "LineNumber": "{{LineNumber:number int}}",
      "ItemId": "{{ItemId}}",
      "Quantity": "{{LineQuantity:number}}",
      "Shipments": [
        {
          "Store": "{{Store}}",
          "Quantity": "{{ShipmentQuantity:number}}",
          "Date": "{{ShipmentDate:date iso}}"
        }
      ]
    }
  ]
}
```

| OrderId | Supplier | LineNumber | ItemId | LineQuantity | Store | ShipmentQuantity | ShipmentDate |
|---|---|---|---|---|---|---|---|
| PO-1 | ACME | 1 | SKU-1 | 240 | ST-1 | 120 | 2026-12-15 |
| PO-1 | ACME | 1 | SKU-1 | 240 | ST-2 | 120 | 2026-12-18 |
| PO-1 | ACME | 2 | SKU-2 | 50 | ST-1 | 50 | 2026-12-15 |

Those three rows make one order with two lines, the first with two shipments.

- Rows that agree on every field outside the arrays make one request. The same rule groups each level inside it. So the outer values are repeated on every row of the file.
- Arrays can be nested up to three deep.
- Two arrays side by side at the same level: only one of them repeats. Say so to the user.
- **An outer array needs a column that says which element a row belongs to** (`LineNumber` above). A generated value doesn't count: a carton holding only `{{A8:sequence local}}` and its items makes a new carton for every row. Take the carton number from the file, `{{CartonNumber:number int}}`, or send a carton reference beside the sequence. The innermost array needs nothing: every row is an element.
- Only with arrays inside arrays: tell the user to raise the "… per request" setting on Run file's Review step (here, Lines per request) to at least the most lines one order has. At 1, each line goes in a request of its own. An order with one array of lines needs no setting.
- An array of plain values works: `"Tags": ["{{tag}}"]`.
- A body that is a list of records, `[ { … } ]` or `{ "Data": [ { … } ] }`, packs many rows into each request.

## Types, extras and flags

| Write | Means | Sent |
|---|---|---|
| `{{x}}` or `{{x:string}}` | text; spaces at the ends are trimmed | `"abc"` |
| `{{x:string 5}}` `3..` `..50` `3..50` | exactly 5; at least 3; at most 50; 3 to 50 characters | |
| `{{x:number}}` | a number | `12.5` |
| `{{x:number int}}` `>0` `>=0` `<100` `1..999` | whole; above 0; and so on. They combine: `number int 1..999` | |
| `{{x:number <=@other}}` | compared with another variable on the row | |
| `{{x:boolean}}` | true/false, yes/no, 1/0, on/off, active/inactive | `true` |
| `{{x:date}}` | a date **with no dashes** | `"20261215"` |
| `{{x:date iso}}` | a date with dashes: use this when the example has `2026-12-15` | `"2026-12-15"` |
| `{{x:date DD/MM/YYYY}}` | any other format, from YYYY YY MM DD HH hh mm ss A; in single quotes if it has a space | `"15/12/2026"` |
| `{{x:datetime}}` | use this when the example has `2026-12-15T09:30:00` | `"2026-12-15T09:30:00"` |
| `{{x:datetime iso}}` | use this when the example ends in `.000Z` | `"2026-12-15T09:30:00.000Z"` |
| `{{x:date iso +2d}}` | shifted: `d` days, `w` weeks, `M` months, `y` years, `h` hours, `m` minutes | |

Flags, after the extras:

| Flag | When the cell is blank |
|---|---|
| *(none)* | required: Dobermann asks for it before sending |
| `opt` | the key is left out: `{{x:string ..50 opt}}` |
| `null` | `null` is sent: `{{x:number null}}` |

`asString` sends a number or boolean as text. `noTrim` keeps spaces at the ends. To send another value for a blank, use the step `if:blank 'EA'`. There is no `required` and no `default`.

## Values Dobermann fills in

`A8:` and `ENV:` are written exactly as they are, in place of a name. `sequence` is not a type: `{{OrderNo:sequence}}` is a mistake, `{{A8:sequence}}` is right. And `{{RunAt:datetime}}` is a column called RunAt: the time of the run is `{{A8:datetime}}`. They need no column in the file.

| Write | Gives |
|---|---|
| `{{A8:sequence}}` | 1, 2, 3… never reused; one per request, or one per element inside an array |
| `{{A8:sequence local}}` | 1, 2, 3… starting again in each request's array: use for line numbers |
| `{{A8:date}}`, `{{A8:date iso}}` | today, UTC: `20261215`, `2026-12-15` |
| `{{A8:datetime}}`, `{{A8:datetime iso}}` | now, UTC: `2026-12-15T09:30:00`, `2026-12-15T09:30:00.000Z` |
| `{{ENV:org}}` | the variable `org` of the chosen environment |

Pad a sequence to a fixed width with a step, and join any of them with text: `"WEB-{{A8:date}}-{{A8:sequence | pad:6}}"` gives `WEB-20261215-000042`.

## Steps

Every function there is:

- **Text:** `trim` `upper` `lower` `dropzeros` `oneline` `text` `length` `first:4` `last:4` `pad:6` (zeros on the left) `pad:8 ' '` `replace:'-' ''` `join:@ ' ' @other`
- **Numbers:** `number` `add:1` `subtract:1` `multiply:@other` `divide:100` `pctfrom:@other` `round:2` `floor` `ceil`
- **Conditions:** `if:<test> <then> <otherwise>`. Without an otherwise, the value is left as it is.
  Several can follow each other: `if:='A' 'ACTIVE' | if:='I' 'INACTIVE'`.
  Tests: `blank` `!blank` `='EA'` (any capitals) `=='EA'` (exact) `!='EA'` `>50` `>=50` `<50` `<=50` `~'hold'` (contains) `!~'hold'`, or two variables, `@picked=@ordered`
- **Lookup:** `lookup:<table> <from column> <to column>` swaps a code using a lookup table the user has in Dobermann. To match on several fields, write each as `column=value`, then the column to send: `lookup:shipcodes order_type=@orderType store_code=@store ship_code`. Every one must match, and the first matching row is used. `list:'EA' 'BOX'` or `list:<table> <column>` checks that the value is one of them, capitals included (put `upper` before it if the file is mixed). A value that isn't found stops the row.

In a step, `@` alone is the value so far, and `@name` is another variable of the template.

```
{{Status | if:='Y' 'ACTIVE' 'INACTIVE'}}
{{Uom | if:blank 'EA' | lookup:uom erp wms}}
{{Weight:number >0 | replace:'kg' '' | trim | number | round:3}}
```

## Calculated values

A value worked out from others starts with `FX:`, and its first step names what it starts from:

```
"Total": "{{FX:Total:number | @Quantity | multiply:@Price | round:2}}"
```

`@Quantity` and `@Price` must each be a variable somewhere in the template. If one of them is only in the file and is not sent, it is an **input**: write its name with no `@`, and its type if it is a number.

```
"Quantity": "{{Quantity:number}}",
"Total": "{{FX:Total:number | @Quantity | multiply:UnitPrice:number | round:2}}"
```

Here `UnitPrice` is a column of the file that is used and never sent. Writing `@UnitPrice` would be an error, because no variable has that name.

- A date worked out from another is the same variable again, shifted: `"InvoiceDate": "{{InvoiceDate:date iso}}", "DueDate": "{{InvoiceDate:date iso +30d}}"`. No `FX:` needed.
- Text before a value: `{{FX:Ref:string | @OrderId | join:'WEB-' @}}`, or simply `"WEB-{{OrderId}}"`.
- An `FX:` value can also start from an input (`UnitPrice:number | …`), fixed text or a fixed number: `{{FX:PayPercent:number | 100 | subtract:@Discount}}`.
- It has no checks of its own. Put them on the variables it uses.
- Brackets work out first, one level deep: `subtract:(@gross | multiply:0.1)`.

## What Argot can't do

Say so, and give the alternative:

- **Split a value** (a full name into first and last): there is no split. The user splits the column in the spreadsheet first.
- **Read a date like 15/12/2026 from the file:** the template sets the format that is *sent*. The file's format is set when the columns are matched, on Run file's Map step, with **Read date** (DD/MM/YYYY).
- **Add up rows** (an order total from its lines): there is no sum. The total has to be a column.
- **Leave out a whole object or array** on a condition: only a key with a value can be left out, with `opt`.

## Check before you answer

- Every `{{` has its `}}`, and every placeholder is inside double quotes.
- Each array has one element.
- Every date has `iso` if the example has dashes.
- Every generated value starts `A8:`.
- Every `@name` is a variable in the template; anything else is an input, without the `@`.
- Every step is in the list above.
- The code block is valid JSON with no comments.

You can't run the template. The user can: Dobermann marks mistakes in the Body editor, and Run file's Review step shows the first requests before anything is sent.
