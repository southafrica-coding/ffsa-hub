# HULC seed files — NOT APPLIED

These files are **not migrations** and are **not applied** anywhere.
Vercel previews share the production database, so running either file
is Jack's call, after migrations 479–483 are applied with his OK.

| File | What | Before running |
|---|---|---|
| `01_regions_campuses.NOT_APPLIED.sql` | Regions and campuses from the HULC blueprint (Gauteng, Free State, Western Cape; Tuks, Wits, UFS Bloem, UCT, Stellenbosch, Tygerberg, Living Room Tours). | TJ / Ashlyn / Chandré confirm the final list (plan §5b: the org chart names UJ, CUT, NWU instead). Edit the list, statuses and colours. |
| `02_first_national_admins.NOT_APPLIED.sql` | Grants `national_admin` (national scope) to the first three HULC national admins: TJ, Chandré and Ashlyn. | Jack fills in the three placeholder emails (the Hub login email of each person's existing `public.users` row). The file refuses to run while a placeholder is left. |

Run order: 01, then 02 (02 does not depend on 01). Each is one
transaction and is safe to run twice.

No phone numbers, emails or user ids of real people are stored in
this repo. Only first names appear, as labels.
