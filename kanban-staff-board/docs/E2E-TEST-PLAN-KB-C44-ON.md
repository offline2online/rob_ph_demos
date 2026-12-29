# Staff Kanban end-to-end test plan: KB-C44 onwards

Continues `E2E-TEST-PLAN-TC26-TC66.md`, which has no room left on the board (a
document there holds 20,000 characters). The cases run in every profile of the
viewport matrix, against the console, in
`backlog-tracker/test/ui/staff-kanban.test.mjs`. They open a ticket as found.

| Case | Requirement | Where | Steps | Expected |
| --- | --- | --- | --- | --- |
| KB-C44 | KB-MOD-3b | Console | On PH-20 press Like then Rocket on Huy's comment, press Like again; let Huy's like arrive; press Like; rest on it. React while a comment is half typed and while one is being edited. Edit and delete a comment with reactions. As a viewer, press one. Refuse a write. Sign in with Rob's second address | Counts, pressed state and full names follow each press; only `reactions` is written: no edited label, ticket change or History line; typed text, cursor and editor stay; an edit keeps reactions; the viewer writes nothing; the refusal is said and nothing shows as given; one person counts once |
