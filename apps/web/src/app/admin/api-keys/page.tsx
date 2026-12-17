import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { musicApi } from "@/lib/music-client";
import { getErrorMessage } from "@/lib/utils/error";
import { readResponse } from "@dpmedia/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const KEYS_QUERY = ["music", "admin", "api-keys"] as const;
export const AGENT_ENDPOINT = "https://api.deadpartymedia.com/music/agent/events";

function agentInstructions(key: string) {
  return `You can post shows to Dead Party Media (deadpartymedia.com) from event flyers.

When I send you a flyer, read it and POST it as a draft:

  POST ${AGENT_ENDPOINT}
  Header: x-api-key: ${key}
  Body (multipart/form-data):
    flyer: the flyer image file (JPEG/PNG/WebP, under 12 MB)
    event: JSON text with these fields
      title (required)       e.g. "Dead Party Presents: Cover Show"
      date (required)        YYYY-MM-DD; pick the next upcoming year if the flyer has none
      venue (required)       the venue's NAME (e.g. "Vino's"), not its street address.
                             Venues saved on the site are matched and their address filled in;
                             a new venue is added to the site from location (needs a city and
                             a two-letter state).
      time                   the show/start time, e.g. "7:45 PM" or "19:45" (not doors)
      location               the venue's full address, e.g. "508 Sherwood Ave, Sherwood, AR 72120"
      price                  e.g. "$15"
      ticketLink             https URL, only if printed on the flyer
      description            one or two plain sentences (all ages, doors time, address)
      artists                list of PERFORMERS on the bill. For cover shows, list the
                             band playing (Crybabie), not the band being covered
                             (Britney Spears). Performers not on the site yet get a
                             new artist profile, linked to the show.
      genre                  one of COUNTRY, EDM, HARDCORE & ROCK, HIP-HOP & R&B, OTHER

Example:
  curl -X POST ${AGENT_ENDPOINT} \\
    -H "x-api-key: ${key}" \\
    -F flyer=@flyer.jpg \\
    -F 'event={"title":"Dead Party Presents: Cover Show","date":"2026-12-18","time":"7:45 PM","venue":"Vino'"'"'s","location":"923 W 7th St, Little Rock, AR 72201","price":"$15","artists":["Crybabie","Aurora the Band","Render","FKN Slayer"]}'

The show is saved as a DRAFT. If the response says createdVenue: true, tell me the venue
was added to the site, and list any createdArtists (new artist profiles). A 409 means the
show is already on the site: send me its editUrl instead. Reply to me with what you posted and the editUrl from the
response so I can check it and publish. Never share this key.`;
}

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  } catch {
    toast.error("Couldn't copy to the clipboard");
  }
}

export default function ApiKeysPage() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("90");
  const [created, setCreated] = useState<{ key: string; name: string | null } | null>(null);
  const keys = useQuery({
    queryKey: KEYS_QUERY,
    queryFn: async () => readResponse(musicApi.admin["api-keys"].$get()),
  });
  const create = useMutation({
    mutationFn: async () =>
      readResponse(
        musicApi.admin["api-keys"].$post({
          json: { name: name.trim(), expiresInDays: expiresInDays ? Number(expiresInDays) : null },
        }),
      ),
    onSuccess: (result) => {
      setCreated({ key: result.key, name: result.name });
      setName("");
      void queryClient.invalidateQueries({ queryKey: KEYS_QUERY });
    },
    onError: (error) => toast.error(getErrorMessage(error, "Couldn't create the key")),
  });
  const revoke = useMutation({
    mutationFn: async (id: string) =>
      readResponse(musicApi.admin["api-keys"][":id"].$delete({ param: { id } })),
    onSuccess: () => {
      toast.success("Key revoked");
      void queryClient.invalidateQueries({ queryKey: KEYS_QUERY });
    },
    onError: (error) => toast.error(getErrorMessage(error, "Couldn't revoke the key")),
  });

  return (
    <div className="max-w-4xl">
      <h1 className="mb-2 text-3xl font-black">API keys</h1>
      <p className="mb-6 text-gray-400">
        Give a key to your own AI agent (ChatGPT, Claude, or any assistant that can make web
        requests) so it can post show flyers for you.
      </p>

      <div className="mb-8 grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-gray-800 bg-[#111111] p-5">
          <h2 className="mb-3 font-bold">How to use it with an agent</h2>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-gray-400">
            <li>
              Create a key below and give it a name you&rsquo;ll recognise, like the agent&rsquo;s.
            </li>
            <li>
              Right away, before you click Done, click{" "}
              <span className="text-white">Copy instructions for your agent</span> and paste them
              into your agent (a custom GPT, a Claude project, or a new chat). The key is only shown
              once; if you lose it, revoke it and make a new one.
            </li>
            <li>
              Send it a flyer and say &ldquo;post this show&rdquo;. It reads the flyer and posts it.
            </li>
            <li>
              It replies with a link. Open it, check the details, and publish the show from Events.
            </li>
          </ol>
        </div>
        <div className="rounded-lg border border-gray-800 bg-[#111111] p-5">
          <h2 className="mb-3 font-bold">What a key can do</h2>
          <ul className="list-disc space-y-2 pl-5 text-sm text-gray-400">
            <li>
              Post a show with its flyer, saved as a <span className="text-white">draft</span>. The
              show isn&rsquo;t public until someone publishes it.
            </li>
            <li>
              Link the lineup to artist profiles, creating a placeholder profile (&ldquo;Profile
              pending update&rdquo;) for any performer who isn&rsquo;t on the site yet, the same as
              the flyer import does. Link the show to a saved venue. A venue that isn&rsquo;t saved
              yet is added from the flyer&rsquo;s address (when it has a city and state) and shows
              on the Venues list right away (edit or delete it under Admin &rarr; Venues).
            </li>
            <li>
              <span className="text-white">Nothing else:</span> it can&rsquo;t sign in, edit or
              delete anything, see users, or make more keys.
            </li>
            <li>
              It posts under your name, and stops working if you revoke it, it expires, or you stop
              being a super admin. Keep it private; revoke it if it leaks.
            </li>
          </ul>
        </div>
      </div>

      <form
        className="mb-8 grid gap-4 rounded-lg border border-gray-800 bg-[#111111] p-6 sm:grid-cols-[1fr_160px_auto] sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <div>
          <Label htmlFor="key-name">Name</Label>
          <Input
            id="key-name"
            placeholder="e.g. My assistant"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="key-expiry">Expires</Label>
          <select
            id="key-expiry"
            className="h-10 w-full rounded-md border border-gray-800 bg-[#0A0A0A] px-3 text-sm"
            value={expiresInDays}
            onChange={(event) => setExpiresInDays(event.target.value)}
          >
            <option value="30">In 30 days</option>
            <option value="90">In 90 days</option>
            <option value="365">In a year</option>
            <option value="">Never</option>
          </select>
        </div>
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          <KeyRound className="mr-2 h-4 w-4" />
          {create.isPending ? "Creating…" : "Create key"}
        </Button>
      </form>

      {created ? (
        <div className="mb-8 rounded-lg border border-[#7CFC00]/50 bg-[#7CFC00]/5 p-6">
          <p className="mb-3 font-bold">
            Your new key{created.name ? ` (${created.name})` : ""}. Copy it now: it won&rsquo;t be
            shown again.
          </p>
          <code className="mb-4 block break-all rounded bg-black p-3 text-sm text-[#7CFC00]">
            {created.key}
          </code>
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="outline" onClick={() => copy(created.key, "Key")}>
              <Copy className="mr-2 h-4 w-4" />
              Copy key
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => copy(agentInstructions(created.key), "Agent instructions")}
            >
              <Copy className="mr-2 h-4 w-4" />
              Copy instructions for your agent
            </Button>
            <Button type="button" variant="ghost" onClick={() => setCreated(null)}>
              <Check className="mr-2 h-4 w-4" />
              Done
            </Button>
          </div>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-lg border border-gray-800 bg-[#111111]">
        <table className="w-full text-sm">
          <thead className="bg-[#0A0A0A] text-left text-gray-400">
            <tr>
              <th className="p-3">Name</th>
              <th className="p-3">Owner</th>
              <th className="p-3">Key</th>
              <th className="p-3">Last used</th>
              <th className="p-3">Expires</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {keys.isPending ? (
              <tr>
                <td className="p-3 text-gray-400" colSpan={6}>
                  Loading…
                </td>
              </tr>
            ) : keys.data?.keys.length ? (
              keys.data.keys.map((key) => (
                <tr key={key.id} className="border-t border-gray-800">
                  <td className="p-3">{key.name}</td>
                  <td className="p-3 text-gray-400">{key.ownerName}</td>
                  <td className="p-3 font-mono text-gray-400">
                    {key.start ? `${key.start}…` : "—"}
                  </td>
                  <td className="p-3 text-gray-400">
                    {key.lastRequest ? new Date(key.lastRequest).toLocaleString() : "Never"}
                  </td>
                  <td className="p-3 text-gray-400">
                    {key.expiresAt ? new Date(key.expiresAt).toLocaleDateString() : "Never"}
                  </td>
                  <td className="p-3 text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={revoke.isPending}
                      className="border-gray-700 bg-transparent text-xs text-red-500 hover:text-red-400"
                      onClick={() => {
                        if (
                          window.confirm(`Revoke "${key.name}"? Agents using it will stop working.`)
                        )
                          revoke.mutate(key.id);
                      }}
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      Revoke
                    </Button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td className="p-3 text-gray-400" colSpan={6}>
                  No keys yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
