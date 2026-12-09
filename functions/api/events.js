// Cloudflare Pages Function: /api/events
// Reads active church events from static data and automatically filters out
// past single-day events at 00:00 America/Los_Angeles.

function getLosAngelesDateStr(now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function isEventExpired(evt, todayLA) {
  if (!evt || typeof evt !== "object") return false;
  if (evt.recurrenceType === "weekly" || evt.recurrenceType === "biweekly_month") {
    return false;
  }
  if (!evt.date || !/^\d{4}-\d{2}-\d{2}$/.test(evt.date)) {
    return false;
  }
  return evt.date < todayLA;
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const todayLA = getLosAngelesDateStr();
  let eventsList = [];

  try {
    const dailyEventsUrl = new URL(`/daily-events.json?t=${Date.now()}`, url.origin);
    const dailyRes = await fetch(dailyEventsUrl.toString());
    if (dailyRes.ok) {
      const dailyJson = await dailyRes.json();
      if (Array.isArray(dailyJson?.events) && dailyJson.events.length > 0) {
        eventsList = dailyJson.events;
      }
    }
  } catch {}

  if (eventsList.length === 0) {
    try {
      const masterUrl = new URL(`/canaan_master_data.json?t=${Date.now()}`, url.origin);
      const masterRes = await fetch(masterUrl.toString());
      if (masterRes.ok) {
        const masterJson = await masterRes.json();
        if (Array.isArray(masterJson?.data?.events)) {
          eventsList = masterJson.data.events;
        }
      }
    } catch {}
  }

  const activeEvents = eventsList.filter((evt) => !isEventExpired(evt, todayLA));

  return new Response(
    JSON.stringify({
      success: true,
      dateStr: todayLA,
      timezone: "America/Los_Angeles",
      data: activeEvents
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Access-Control-Allow-Origin": "*"
      }
    }
  );
}
