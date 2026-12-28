# Schedule contract

How a location's schedules for a template are described, stored, evaluated and handed over. Personalisation Hub (PH)
Core does not schedule these templates yet, so this app manages them per location, in the way PH Core's campaign
schedules work. PH Core can take them over later behind the same contract, with no change to the editor.

- Machine-readable API: [schedules.openapi.json](schedules.openapi.json) (OpenAPI 3.1). Contract version **1.0**.
- Model followed: the help centre article "Schedule a campaign" (Campaigns → Scheduling).
- **This is this app's own API. It is not a description of an API PH Core has.** What PH Core still has to confirm is in
  [To confirm with PH Core](#to-confirm-with-ph-core).

## What it applies to

A schedule belongs to one **location** and one **template** (`pharmacyId` + `templateId`). Today a template is any
promotion an administrator adds with New promotion, or a template the location made itself ([DATA-CONTRACT.md](DATA-CONTRACT.md)
→ "Launched templates"), by its own id.

A location's own templates all play in one standing campaign (`promo=own`), which PH Core cannot schedule template by
template. Their schedules therefore always stay with this app: `managers` is `["app"]`, and handing them over answers
`409 managed-in-this-app`. For them, "activated" means launched.

It never applies to **Sales Promos, Morning, Afternoon, Closed or Seasonal**. PH Core schedules those, or they play by
date, and they keep that behaviour. The API answers `409 schedules-not-supported` for them. A promotion's own
**Schedule** field (No schedule or Annual, shared by every location, [DATA-CONTRACT.md](DATA-CONTRACT.md) → Promo IDs) is
information for PH Core, is separate, and is unchanged.

A schedule **restricts** playback; it does **not** activate anything. With no schedule, a template runs continuously once
it is activated.

## The schedule object

| Field | Type | Required | Rules |
|---|---|---|---|
| `id` | string | set by the manager | Kept when schedules are handed over |
| `name` | string | yes | 1 to 80 characters; spaces are tidied |
| `touchPoint` | string or null | no | Reference to a touch-point. Empty in the prototype |
| `playlists` | string[] | no | Up to 20 references to playlists. Empty in the prototype |
| `mode` | enum | yes | `all-day`, `time-range`, `opening-hours` |
| `timeRange` | `{from, to}` or null | for `time-range` | `HH:MM`. `to` at or before `from` runs past midnight; the two cannot be equal |
| `start` | `{date, time}` | yes | `YYYY-MM-DD` and `HH:MM` on the store's clock |
| `end` | `{date, time}` | yes | After `start` |
| `repeat` | enum | yes | `none`, `daily`, `weekdays`, `weekends`, `weekly` |
| `version` | integer | set by the manager | 1, then one more on every change |
| `createdAt`, `updatedAt` | ISO 8601 UTC | set by the manager | |

```json
{
  "id": "5b1f0c2a9d3e4f60718a",
  "name": "Weekday lunch 12-2",
  "touchPoint": null,
  "playlists": [],
  "mode": "time-range",
  "timeRange": { "from": "12:00", "to": "14:00" },
  "start": { "date": "2026-11-02", "time": "00:00" },
  "end": { "date": "2027-06-30", "time": "23:59" },
  "repeat": "weekdays",
  "version": 1,
  "createdAt": "2026-11-01T22:14:05.000Z",
  "updatedAt": "2026-11-01T22:14:05.000Z"
}
```

A template has at most 20 schedules at a location.

## Endpoints

Base: `/api/admin/pharmacies/{pharmacyId}/templates/{templateId}`. All need the editor's sign-in
(`Authorization: Bearer …`), and are the same on Firebase and AWS.

| Method | Path | Who | Answer |
|---|---|---|---|
| GET | `/schedules` | Store user (own location), administrator | `200` `{contractVersion, pharmacyId, storeCode, templateId, managedBy, readOnly, managers, count, schedules}` |
| POST | `/schedules` | Store user (own location), administrator | `201` the schedule |
| GET | `/schedules/{scheduleId}` | Store user (own location), administrator | `200` the schedule |
| PUT | `/schedules/{scheduleId}` | Store user (own location), administrator | `200` the schedule. The body is the whole schedule |
| DELETE | `/schedules/{scheduleId}` | Store user (own location), administrator | `200` `{id, deleted: true}` |
| PUT | `/schedules-manager` | Administrator | `200` as GET `/schedules`. Body `{"managedBy": "app"}` or `{"managedBy": "ph-core"}` |

**Concurrent changes.** Send the version you read as `If-Match: "<version>"` on PUT and DELETE. If the schedule has changed
since, the answer is `409 version-conflict` and nothing is written. Without it the last write wins.

**Audit log.** Every add, change, delete and change of manager is logged with who, when, before and after, the location and
the template (`entity` `schedule` or `schedule-set`).

## Validation and errors

Errors are `{"error": {"code", "message", "details"?}}`. `message` is plain words, ready to show. For
`invalid-schedule`, `details` lists every problem as `{field, message}`. Test `code`, never `message`.

| Status | Code | When |
|---|---|---|
| 400 | `invalid-schedule` | A field is missing or wrong, the end is not after the start, or the schedule would never play |
| 400 | `invalid-request` | The body is not a JSON object, or `managedBy` is not a known manager |
| 401 | `unauthenticated` | No sign-in, or one that is not accepted |
| 403 | `forbidden` | Not your location (also for one that does not exist), or an administrator's action |
| 404 | `not-found` | No such location, template or schedule |
| 409 | `version-conflict` | Someone else changed it first |
| 409 | `too-many-schedules` | The template has 20 at this location |
| 409 | `managed-in-personalisation-hub` | PH Core manages these schedules, so this app cannot change them |
| 409 | `managed-in-this-app` | Handing over the schedules of a template the location made itself |
| 409 | `schedules-not-supported` | A standard promotion, or one on a seasonal template |
| 503 | `ph-core-unavailable` | PH Core manages them, or would, and its provider is not on |

"Would never play" means none of the schedule's days and times fall between its start and its end, for example Weekends
from a Monday to the Friday. It is not checked for `opening-hours`, because a store's hours can change.

## Time zone rules

- Dates and times carry no offset. They are on the **store's clock**: `store_timezone` from the Location API, read by the
  same rules as the Open today bar. The player's own clock zone is never used.
- **Start is included, end is not.** 12:00 to 14:00 stops at 14:00 exactly. `23:59` as an end means the end of that day, so
  there is no gap at midnight.
- **Clocks going forward:** a time that is skipped counts as the moment the clocks change. 01:00 to 02:30 on that night ends
  when 2am becomes 3am.
- **Clocks going back:** a time that happens twice starts at the first and ends at the second, so nothing is cut short.
- A template's schedules follow the store if its time zone is corrected: nothing is converted when it is saved.

## Evaluation

One evaluator, `pharmacy-screen/js/schedule.js` → `evaluateSchedules()`, is used by the editor and the screen. It takes the
schedules, the store (`tz`, weekly hours, special hours), an instant, and whether the template is activated.

| State | Meaning |
|---|---|
| `live` | Activated, and inside at least one schedule. With no schedules: always |
| `scheduled` | Activated, not playing now, and a schedule has more to come |
| `ended` | Activated, and every schedule is over |
| `off` | Not activated, whatever its schedules say |

It also returns `nextChange` (the instant the state next changes) and `nextState`. Both are null when nothing is due, or
nothing within 400 days.

**Mode** decides the hours of a day. `all-day` is midnight to midnight. `time-range` is the range. `opening-hours` is the
store's weekly hours, replaced on a special date by that date's hours, and nothing on a closed one.

**Repeat** decides the days, from the start date to the end date: `daily` every day, `weekdays` Monday to Friday, `weekends`
Saturday and Sunday, `weekly` the start date's weekday. `none` is every day in one stretch for `all-day` and
`opening-hours`; a `time-range` that does not repeat plays once, on the start date.

**Past midnight.** A session belongs to the day it opens. Weekdays 22:00 to 02:00 plays into Saturday morning, and not on
Monday before 22:00. Weekly opening hours that run into a special date stop at midnight, as the Open today bar has it.

**Several schedules.** The template is live when any one matches. Sessions that touch or overlap are one period.

A schedule the evaluator cannot read (a mode or repeat added later) never plays, and the others still count.

### On the screen

A location's own templates carry theirs in `own[].schedules`. Outside them the next live template plays instead, and the
Fallback only when none is live. The rest of this section is about promotions.

The published config (`GET /api/screens/{storeCode}`) carries each promotion's schedules when this app manages them:
`promotions.<promoId>.schedules`, an array of `{id, mode, timeRange, start, end, repeat}`. Names and references are not
published. Inside a schedule the promotion plays as before. Outside them the screen shows the location's branded
Fallback. It changes over by itself on the minute, and works offline from its last good data. PH Core playing the campaign
is what activates it, so `off` does not arise on the screen.

When PH Core manages them, `promotions.<promoId>.schedulesManagedBy` is `"ph-core"` and no schedules are published: PH Core
restricts its own campaign, and a second copy here could disagree with it. Download MP4 ignores schedules.

## Ownership and hand-over

Each template's schedules at a location have one manager, `managedBy`:

| | `app` (default) | `ph-core` |
|---|---|---|
| Kept in | This app's store (`scheduleSets`) | PH Core |
| This app | Reads and changes them | Reads them; the editor shows them read-only |
| The screen | Follows them | Plays when PH Core plays the campaign |

Both sit behind one provider interface in `pharmacy-screen/config-api/src/schedules/providers.js` (`list`, `create`,
`update`, `remove`, `replaceAll`). The PH Core provider is a **mock of this contract**, off by default. Setting
`PS_PH_CORE_SCHEDULES=mock` turns it on ([CONFIGURATION.md](CONFIGURATION.md)). An administrator then gets a **Managed
by** drop-down in the Schedules section.

To hand over to the real PH Core:

1. PH Core confirms the list below.
2. Update `config-api/src/schedules/ph-core-adapter.js`, the only file that knows PH Core's names, to what was confirmed.
3. Replace the mock provider with one that calls PH Core's API, through the same adapter, and turn it on.
4. Run the contract tests on it (`config-api/test/schedules.test.js`; every provider runs the same ones).
5. Agree how a `templateId` and `pharmacyId` map to PH Core's campaign and store.
6. For each template and location, an administrator sets **Managed by** to Personalisation Hub. PH Core takes the schedules
   as they are, ids included, and then becomes the manager. If they changed meanwhile, nothing is handed over.
7. Check that the editor shows the same schedules, read-only.

Setting it back to This app takes PH Core's schedules back the same way.

## Versioning

- `contractVersion` is `major.minor`. The OpenAPI file's `info.version` follows it.
- **Minor** (1.0 → 1.1): an optional field, or a new mode or repeat value. Readers ignore fields they do not know, and treat
  an unknown mode or repeat as never playing. Deploy the screens before the editor offers a new value.
- **Major**: a field removed or renamed, a changed meaning or a new required field. It gets a new path, beside the old one
  until nothing uses it.

## To confirm with PH Core

The product documents name the Scheduling tab's columns and steps, not its API. These are this app's own choices until PH
Core confirms them. None is presented as PH Core's.

| # | Unconfirmed | Used here |
|---|---|---|
| 1 | Every API field name and value name | The product's labels, in the adapter only: Name, Touch Point, Playlist(s), Mode, Start Time, Repeat Option |
| 2 | The label or field for the end, the time range, the id, the version and the timestamps | "End Time", "Time Range", "Schedule ID", "Version", "Created", "Updated" |
| 3 | The exact wording of the three modes | "All day", "Specific time range", "Store opening hours" |
| 4 | **The full list of repeat options.** The article gives only "for example daily" | `none`, `daily`, `weekdays`, `weekends`, `weekly` |
| 5 | Whether weekly repeats can name several days, and whether monthly or yearly exist | No |
| 6 | Whether End is required, or a schedule can be open-ended | Required |
| 7 | What a schedule that does not repeat does over several days | A time range plays once, on the start date; the other modes run throughout |
| 8 | Whether the end minute is included, and how 23:59 is read | End excluded; 23:59 is the end of the day |
| 9 | Which day an overnight session belongs to | The day it opens |
| 10 | What happens in the skipped and repeated hours of daylight saving | As in Time zone rules |
| 11 | Whether opening-hours mode follows special hours and closed days | Yes |
| 12 | How touch-points and playlists are identified, and whether either is required | Optional string references |
| 13 | Limits: name length, schedules per campaign | 80 characters, 20 schedules |
| 14 | Concurrency (versions or timestamps), and the error format | `version` with `If-Match`; the errors above |
| 15 | How PH Core authenticates this app, and how a location and template map to a store and campaign | Not decided |
| 16 | In PH Core one set of schedules applies to a campaign in every store. Whether it can hold one set per location | Per location here |
