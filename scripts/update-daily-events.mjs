#!/usr/bin/env node
/**
 * Daily Church Events & Gatherings Auto-Updater (runs daily at 00:00 America/Los_Angeles)
 *
 * 1. Prunes expired one-time / specific-date events whose date is strictly before today's LA date (date < todayLA).
 *    Events taking place on today's date stay visible all day and are removed at the next 00:00.
 * 2. Updates:
 *    - src/data/eventsData.ts
 *    - public/canaan_master_data.json
 *    - public/daily-events.json
 *
 * Usage:
 *   node scripts/update-daily-events.mjs
 *   node scripts/update-daily-events.mjs --date=2026-12-13
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const EVENTS_TS_PATH = path.join(ROOT, 'src', 'data', 'eventsData.ts');
const MASTER_JSON_PATH = path.join(ROOT, 'public', 'canaan_master_data.json');
const PUBLIC_DAILY_EVENTS_PATH = path.join(ROOT, 'public', 'daily-events.json');

function getLosAngelesDateStr(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getArgDate() {
  const arg = process.argv.find((a) => a.startsWith('--date='));
  if (arg) {
    const val = arg.split('=')[1]?.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  }
  return getLosAngelesDateStr();
}

function isEventExpired(evt, todayLA) {
  if (!evt || typeof evt !== 'object') return false;
  if (evt.recurrenceType === 'weekly' || evt.recurrenceType === 'biweekly_month') {
    return false;
  }
  if (!evt.date || !/^\d{4}-\d{2}-\d{2}$/.test(evt.date)) {
    return false;
  }
  return evt.date < todayLA;
}

function loadCurrentEvents() {
  if (fs.existsSync(MASTER_JSON_PATH)) {
    try {
      const master = JSON.parse(fs.readFileSync(MASTER_JSON_PATH, 'utf-8'));
      if (Array.isArray(master?.data?.events) && master.data.events.length > 0) {
        return master.data.events;
      }
    } catch (err) {
      console.warn('Notice reading canaan_master_data.json:', err.message);
    }
  }

  if (fs.existsSync(EVENTS_TS_PATH)) {
    try {
      const raw = fs.readFileSync(EVENTS_TS_PATH, 'utf-8');
      const match = raw.match(/export const INITIAL_DEFAULT_EVENTS:\s*ChurchEvent\[\]\s*=\s*(\[[\s\S]*\]);/);
      if (match) {
        return JSON.parse(match[1]);
      }
    } catch (err) {
      console.warn('Notice reading eventsData.ts:', err.message);
    }
  }

  return [];
}

function main() {
  const todayLA = getArgDate();
  const currentEvents = loadCurrentEvents();
  const removedEvents = currentEvents.filter((evt) => isEventExpired(evt, todayLA));
  const activeEvents = currentEvents.filter((evt) => !isEventExpired(evt, todayLA));
  const nowIso = new Date().toISOString();

  // 1. Write src/data/eventsData.ts
  const eventsTsContent = `import { ChurchEvent } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - EVENTS & GATHERINGS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Daily 00:00 America/Los_Angeles Schedule Date: ${todayLA}
// Updated at: ${nowIso}
// Total Events: ${activeEvents.length}
// ============================================================================

export const INITIAL_DEFAULT_EVENTS: ChurchEvent[] = ${JSON.stringify(activeEvents, null, 2)};
`;
  fs.mkdirSync(path.dirname(EVENTS_TS_PATH), { recursive: true });
  fs.writeFileSync(EVENTS_TS_PATH, eventsTsContent, 'utf-8');

  // 2. Write public/canaan_master_data.json
  if (fs.existsSync(MASTER_JSON_PATH)) {
    try {
      const master = JSON.parse(fs.readFileSync(MASTER_JSON_PATH, 'utf-8'));
      if (master && master.data) {
        master.data.events = activeEvents;
        if (master.stats) {
          master.stats.totalEvents = activeEvents.length;
        }
        master.dailyEventsDate = todayLA;
        master.exportedAt = nowIso;
        fs.writeFileSync(MASTER_JSON_PATH, JSON.stringify(master, null, 2) + '\n', 'utf-8');
      }
    } catch (err) {
      console.warn('Could not update canaan_master_data.json:', err.message);
    }
  }

  // 3. Write public/daily-events.json
  const dailyEventsPayload = {
    dateStr: todayLA,
    timezone: 'America/Los_Angeles',
    updatedAt: nowIso,
    totalEvents: activeEvents.length,
    prunedCount: removedEvents.length,
    prunedEventIds: removedEvents.map((e) => e.id),
    events: activeEvents,
  };
  fs.mkdirSync(path.dirname(PUBLIC_DAILY_EVENTS_PATH), { recursive: true });
  fs.writeFileSync(PUBLIC_DAILY_EVENTS_PATH, JSON.stringify(dailyEventsPayload, null, 2) + '\n', 'utf-8');

  console.log(
    `[Daily Events 00:00 Update] ${todayLA}: active=${activeEvents.length}, pruned=${removedEvents.length}` +
      (removedEvents.length > 0 ? ` (${removedEvents.map((e) => `${e.id}:${e.date}`).join(', ')})` : '')
  );
}

main();
