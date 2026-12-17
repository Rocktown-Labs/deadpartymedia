# Posting a show to Dead Party Media from a flyer (for AI agents)

A super_admin creates an API key in **Admin → API keys** and gives it to their own agent
(the page has a "Copy instructions for your agent" button with the key filled in). The key acts
as that admin, but **only** for posting shows, and only while they're still a super_admin: every other API route rejects keys with `403`.
Shows are saved as **drafts**; an admin checks and publishes them. A venue the agent's post creates is not a draft: it appears on `/venues` right away.

## Request

```
POST https://api.deadpartymedia.com/music/agent/events
x-api-key: dp_…
Content-Type: multipart/form-data
```

| Part    | What                                              |
| ------- | ------------------------------------------------- |
| `flyer` | The flyer image (JPEG, PNG or WebP, under 12 MB). |
| `event` | JSON text, fields below.                          |

| Field         | Required | Notes                                                                                                                                                                                                                                                                          |
| ------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`       | yes      | e.g. "Dead Party Presents: Cover Show"                                                                                                                                                                                                                                         |
| `date`        | yes      | `YYYY-MM-DD`. If the flyer has no year, use the next upcoming one.                                                                                                                                                                                                             |
| `venue`       | yes      | The venue's **name** ("Vino's"), not its street address. A saved venue (or the start of one's name) gets linked, with its address. A new venue is created from `location` when it has a city and state.                                                                        |
| `time`        | no       | Show/start time, "7:45 PM" or "19:45". Not the doors time. Defaults to 19:00.                                                                                                                                                                                                  |
| `location`    | no       | The venue's full address: "508 Sherwood Ave, Sherwood, AR 72120". Ignored when the venue is already saved. Defaults to "Little Rock, AR".                                                                                                                                      |
| `price`       | no       | e.g. "$15".                                                                                                                                                                                                                                                                    |
| `ticketLink`  | no       | https URL, only if it's on the flyer.                                                                                                                                                                                                                                          |
| `description` | no       | One or two plain sentences (all ages, doors time, address).                                                                                                                                                                                                                    |
| `artists`     | no       | The performers on the bill. For cover shows, the band playing, not the band being covered. Names that match existing artist profiles get linked; anyone else gets a new placeholder profile ("Profile pending update.") linked to the show, like the admin flyer import makes. |
| `genre`       | no       | `COUNTRY`, `EDM`, `HARDCORE & ROCK`, `HIP-HOP & R&B` or `OTHER` (default).                                                                                                                                                                                                     |

## Example

```sh
curl -X POST https://api.deadpartymedia.com/music/agent/events \
  -H "x-api-key: $DEADPARTY_API_KEY" \
  -F flyer=@cover-show.jpg \
  -F 'event={"title":"Dead Party Presents: Cover Show","date":"2026-12-18","time":"7:45 PM","venue":"Vino'"'"'s","location":"923 W 7th St, Little Rock, AR 72201","price":"$15","artists":["Crybabie","Aurora the Band","Render","FKN Slayer"]}'
```

`201` returns `{ id, status: "draft", image, linkedArtists, createdArtists, linkedVenue, createdVenue, editUrl, publicUrl }`. If `createdVenue` is `true`, say the venue was added; list any `createdArtists` (new profiles). Send the
`editUrl` back to the person so they can check and publish the show.

Errors: `400` with `issues` for bad fields, `401` for a missing, revoked or expired key, `403`
if the key's owner can't post events, `409` (with the existing show's `id` and `editUrl`) when a show with the same title is already at that venue on that date, `413` for a flyer over 12 MB, `429` when the key's
hourly limit (300 requests) is reached.
