import {
  ArrowLeft,
  Building2,
  Calendar,
  Clock,
  ExternalLink,
  Globe,
  MapPin,
  Phone,
} from "lucide-react";

import { MerchCarousel } from "@/components/merch/merch-carousel";
import { EventStructuredData } from "@/components/seo/structured-data";
import { useEvent } from "@/lib/api/events";
import { formatEventTime, isPastEventDateKey, parseEventDate } from "@/lib/events/date-state";
import { useVenues } from "@/lib/api/venues";
import { isSafeHttpUrl } from "@/lib/security";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import posthogClient from "posthog-js";

interface EventPageClientProps {
  slug: string;
}

const getInternalReferrerPath = (): string | null => {
  if (typeof window === "undefined") {
    return null;
  }

  const { referrer } = document;
  if (!referrer) {
    return null;
  }

  try {
    const referrerUrl = new URL(referrer);
    return referrerUrl.origin === window.location.origin ? referrerUrl.pathname : null;
  } catch {
    return null;
  }
};

export function EventPageClient({ slug }: EventPageClientProps) {
  const router = useRouter();
  const navigate = useNavigate();
  const { data: event, isLoading } = useEvent(slug);
  const { data: venuesList = [] } = useVenues();

  const matchedVenue = event
    ? venuesList.find(
        (v) =>
          v.name.toLowerCase().trim() === event.venue?.toLowerCase().trim() ||
          v.slug.toLowerCase().trim() === event.venue?.toLowerCase().trim(),
      )
    : null;

  const handleBackClick = () => {
    const internalReferrerPath = getInternalReferrerPath();
    if (internalReferrerPath) {
      router.history.back();
      return;
    }

    navigate({ to: "/events" });
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center">
        <div className="text-xl">Loading...</div>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] text-white flex items-center justify-center">
        <div className="text-center">
          <h1 className="text-4xl font-bold mb-4">Event Not Found</h1>
          <Link to="/events" className="text-[#7CFC00] hover:text-[#7CFC00]/80">
            Back to Events
          </Link>
        </div>
      </div>
    );
  }

  const eventDate = parseEventDate(event.date);
  const isPastEvent = isPastEventDateKey(event.date);

  return (
    <>
      <EventStructuredData event={event} />
      <div className="min-h-screen bg-[#0A0A0A] text-white">
        <main className="pt-40 pb-20">
          <div className="container mx-auto px-6">
            <div className="max-w-6xl">
              {/* Back Button */}
              <button
                type="button"
                onClick={handleBackClick}
                className="inline-flex items-center text-[#7CFC00] hover:text-[#7CFC00]/80 mb-8"
              >
                <ArrowLeft className="w-4 h-4 mr-2" />
                Back to Events
              </button>

              {/* Event Header */}
              <div className="mb-8">
                <div className="flex items-center gap-3 mb-4">
                  <span className="px-3 py-1 bg-[#7CFC00] text-black text-sm font-medium rounded">
                    {event.genre}
                  </span>
                  {isPastEvent && (
                    <span className="px-3 py-1 bg-gray-800 text-gray-300 text-sm font-medium rounded">
                      Past Event
                    </span>
                  )}
                </div>
                <h1 className="text-4xl md:text-5xl font-black mb-4">{event.title}</h1>
              </div>

              {/* Event Image */}
              {event.image && (
                <div className="relative mb-8 flex max-h-[80vh] min-h-[320px] items-center justify-center overflow-hidden rounded-lg border border-gray-800 bg-black md:min-h-[560px]">
                  <img
                    src={event.image}
                    alt={event.title}
                    className="object-contain"
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
                  />
                </div>
              )}

              {/* Event Details Grid */}
              <div className="grid md:grid-cols-3 gap-8 mb-12">
                {/* Main Content */}
                <div className="md:col-span-2">
                  <div className="bg-[#111111] border border-gray-800 rounded-lg p-6 mb-6">
                    <h2 className="text-2xl font-bold mb-4">About This Event</h2>
                    <p className="max-w-none whitespace-pre-line text-gray-300">
                      {event.description || ""}
                    </p>
                  </div>

                  {/* Featured Artists */}
                  {event.artists && event.artists.length > 0 && (
                    <div className="bg-[#111111] border border-gray-800 rounded-lg p-6">
                      <h2 className="text-2xl font-bold mb-4">Featured Artists</h2>
                      <div className="grid sm:grid-cols-2 gap-4">
                        {event.artists.map((artist) => (
                          <Link
                            key={artist.id}
                            to="/artists/$slug"
                            params={{ slug: String(artist.slug) }}
                            className="flex items-center gap-4 p-4 bg-[#0A0A0A] border border-gray-800 rounded-lg hover:border-[#7CFC00] transition-colors"
                          >
                            {artist.image && (
                              <div className="relative w-16 h-16 rounded-full overflow-hidden shrink-0">
                                <img
                                  src={artist.image}
                                  alt={artist.name}
                                  className="object-cover"
                                  style={{
                                    position: "absolute",
                                    inset: 0,
                                    width: "100%",
                                    height: "100%",
                                  }}
                                />
                              </div>
                            )}
                            <div>
                              <h3 className="font-bold hover:text-[#7CFC00] transition-colors">
                                {artist.name}
                              </h3>
                            </div>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Sidebar */}
                <div className="space-y-6">
                  {/* Event Info Card */}
                  <div className="bg-[#111111] border border-gray-800 rounded-lg p-6">
                    <h3 className="text-xl font-bold mb-4">Event Details</h3>
                    <div className="space-y-4">
                      <div className="flex items-start gap-3">
                        <Calendar className="w-5 h-5 text-[#7CFC00] mt-0.5 shrink-0" />
                        <div>
                          <p className="font-medium">
                            {eventDate.toLocaleDateString("en-US", {
                              day: "numeric",
                              month: "long",
                              weekday: "long",
                              year: "numeric",
                            })}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-start gap-3">
                        <Clock className="w-5 h-5 text-[#7CFC00] mt-0.5 shrink-0" />
                        <div>
                          <p className="font-medium">{formatEventTime(event.time)}</p>
                        </div>
                      </div>

                      <div className="flex items-start gap-3">
                        <MapPin className="w-5 h-5 text-[#7CFC00] mt-0.5 shrink-0" />
                        <div>
                          <p className="font-medium">{event.venue}</p>
                          <p className="text-sm text-gray-400">{event.location}</p>
                        </div>
                      </div>

                      {event.price && (
                        <div>
                          <p className="text-sm text-gray-400 mb-1">Price</p>
                          <p className="font-medium text-[#7CFC00]">{event.price}</p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Venue Information Card */}
                  {matchedVenue && (
                    <div className="bg-[#111111] border border-gray-800 rounded-lg p-6">
                      <div className="flex items-center gap-2 mb-3">
                        <Building2 className="w-5 h-5 text-[#7CFC00]" />
                        <h3 className="text-xl font-bold">Venue Info</h3>
                      </div>
                      <p className="font-semibold text-white">{matchedVenue.name}</p>
                      {matchedVenue.address && (
                        <p className="text-sm text-gray-400 mt-0.5">
                          {matchedVenue.address}, {matchedVenue.city}, {matchedVenue.state}{" "}
                          {matchedVenue.zip || ""}
                        </p>
                      )}
                      {matchedVenue.capacity && (
                        <p className="text-xs text-[#7CFC00] font-mono mt-2">
                          Capacity: {matchedVenue.capacity}
                        </p>
                      )}
                      {matchedVenue.genres && (
                        <p className="text-xs text-gray-300 mt-1">Vibe: {matchedVenue.genres}</p>
                      )}
                      {matchedVenue.bookingRates && (
                        <p className="text-xs text-zinc-400 mt-1">
                          Booking: {matchedVenue.bookingRates}
                        </p>
                      )}
                      <div className="mt-4 pt-3 border-t border-gray-800 flex flex-col gap-2">
                        {matchedVenue.website && isSafeHttpUrl(matchedVenue.website) && (
                          <a
                            href={matchedVenue.website}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-[#7CFC00] hover:underline flex items-center gap-1 font-mono uppercase font-bold"
                          >
                            <Globe className="w-3.5 h-3.5" />
                            Visit Venue Website
                          </a>
                        )}
                        {matchedVenue.phone && (
                          <a
                            href={`tel:${matchedVenue.phone}`}
                            className="text-xs text-gray-400 hover:text-white flex items-center gap-1 font-mono"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            {matchedVenue.phone}
                          </a>
                        )}
                        {matchedVenue.address && (
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${matchedVenue.name} ${matchedVenue.address} ${matchedVenue.city} AR`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-gray-400 hover:text-[#7CFC00] flex items-center gap-1"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            Get Directions
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Ticket Link */}
                  {event.ticket_link && isSafeHttpUrl(event.ticket_link) && (
                    <a
                      href={event.ticket_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#7CFC00] px-6 py-3 text-center font-bold text-black transition-colors hover:bg-[#7CFC00]/90"
                      onClick={() => {
                        // Track event ticket clicked (conversion event)
                        posthogClient.capture("event_ticket_clicked", {
                          event_date: event.date,
                          event_genre: event.genre,
                          event_id: event.id,
                          event_location: event.location,
                          event_price: event.price,
                          event_slug: event.slug,
                          event_title: event.title,
                          event_venue: event.venue,
                          ticket_link: event.ticket_link,
                        });
                      }}
                    >
                      Get Tickets
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}
                </div>
              </div>
            </div>
            <MerchCarousel heading="Merch" />
          </div>
        </main>
      </div>
    </>
  );
}
