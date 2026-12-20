import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { BlockKind, PriceLine, TeeSheetSettings, WeatherHour } from "@bookon/core";
import type { SearchParams } from "./search";
import type { SharedCourse } from "./shares";

/**
 * BookOn schema (SPEC section 7, with the changes from docs/m0-review.md).
 * Timestamps are UTC (`timestamptz`). `date` and `time` columns hold Perth
 * calendar dates and wall-clock times as the user sees them.
 */

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const platformEnum = pgEnum("platform", [
  "miclub",
  "quick18",
  "chronogolf",
  "manual",
  "ygb",
]);
/** A golf course (tee times), or a simulator or driving range venue (bays booked by the hour). */
export const venueKindEnum = pgEnum("venue_kind", ["course", "simulator", "range"]);
export const checkStatusEnum = pgEnum("check_status", ["ok", "error"]);
export const contactTypeEnum = pgEnum("contact_type", ["email", "push"]);
export const alertStatusEnum = pgEnum("alert_status", [
  "pending",
  "active",
  "paused",
  "deleted",
  "ended",
]);
export const clickSourceEnum = pgEnum("click_source", ["search", "alert", "directory", "share"]);

/** A venue we report to. One club can have several bookable courses. */
export const clubs = pgTable("clubs", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  contactEmail: text("contact_email"),
  notes: text("notes"),
  createdAt: createdAt(),
  /**
   * What the club tells golfers and BookOn: contacts, tee time rules,
   * description, facilities. The same shape as an application's details
   * (ClubApplicationDetails); the club edits it from its login.
   */
  profile: jsonb("profile").$type<Record<string, unknown>>().notNull().default({}),
  /** The club's own Stripe account, for event entry fees (Milestone 21). */
  paymentAccountId: text("payment_account_id"),
  paymentsReady: boolean("payments_ready").notNull().default(false),
  /** The club owner's agreement to the event payment terms: { by, at, version, text }. */
  eventTerms: jsonb("event_terms").$type<Record<string, unknown>>(),
  /** Golfers can book and pay for tee times on the club's own BookOn page (Milestone 31). */
  onlineBooking: boolean("online_booking").notNull().default(false),
  /** Golfers can cancel for a full refund until this many hours before their time. */
  freeCancelHours: smallint("free_cancel_hours").notNull().default(24),
  /** Email the club about each online booking and cancellation. */
  emailOnlineBookings: boolean("email_online_bookings").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One booking source: a platform calendar we read and link golfers to. */
export const courses = pgTable("courses", {
  id: uuid("id").primaryKey().defaultRandom(),
  clubId: uuid("club_id")
    .notNull()
    .references(() => clubs.id),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  suburb: text("suburb").notNull(),
  /** An AreaId from packages/core/src/areas.ts, for grouping. Admins can change it. */
  area: text("area"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  /** 0 for a simulator or range. */
  holes: smallint("holes").notNull(),
  kind: venueKindEnum("kind").notNull().default("course"),
  platform: platformEnum("platform").notNull(),
  platformConfig: jsonb("platform_config").$type<Record<string, unknown>>().notNull().default({}),
  websiteUrl: text("website_url").notNull(),
  bookingUrl: text("booking_url").notNull(),
  /** Feature flag: switches the course off everywhere at once. */
  enabled: boolean("enabled").notNull().default(false),
  /**
   * Milestone 32: the club has agreed to BookOn reading its tee times. Off, the course shows a
   * link to the club's website only. It never overrides PAUSED_PLATFORMS in packages/core.
   */
  readTimes: boolean("read_times").notNull().default(false),
  /** Milestone 32: the club runs on BookOn's tee sheet, so its times come from there. */
  bookonBooking: boolean("bookon_booking").notNull().default(false),
  /** Milestone 32: a private members' club. Listed with "Members' club, contact the club". */
  membersClub: boolean("members_club").notNull().default(false),
  /** How far ahead the club releases tee times. We never poll past this. */
  bookingWindowDays: smallint("booking_window_days").notNull().default(7),
  /** Typical adult 18 hole fee, for the club report's estimated value. Only where verified. */
  typicalGreenFeeCents: integer("typical_green_fee_cents"),
  notes: text("notes"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Current availability. Each successful check of a course and date replaces
 * that day's rows, so this table only ever holds the latest known state.
 */
export const availabilitySnapshots = pgTable(
  "availability_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    playDate: date("play_date").notNull(),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    holes: smallint("holes").notNull(),
    layout: text("layout"),
    /** The bay at a simulator or range; null for a tee time. */
    bay: text("bay"),
    /** Session lengths in minutes that can start then in that bay. */
    durations: smallint("durations").array(),
    spotsAvailable: smallint("spots_available").notNull(),
    minPlayers: smallint("min_players").notNull().default(1),
    priceCents: integer("price_cents"),
    bookingUrl: text("booking_url"),
    sourceUrl: text("source_url").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("availability_course_date_idx").on(t.courseId, t.playDate),
    index("availability_start_idx").on(t.startTime),
  ],
);

/** When each course and date was last checked. Drives "last checked" labels and stale notices. */
export const availabilityChecks = pgTable(
  "availability_checks",
  {
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    playDate: date("play_date").notNull(),
    status: checkStatusEnum("status").notNull(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }).notNull(),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    teeTimeCount: integer("tee_time_count").notNull().default(0),
    error: text("error"),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.playDate] })],
);

/** One worker pass over one course. Feeds the admin source health view. */
export const fetchRuns = pgTable(
  "fetch_runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: checkStatusEnum("status"),
    dateFrom: date("date_from").notNull(),
    dateTo: date("date_to").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    teeTimeCount: integer("tee_time_count").notNull().default(0),
    error: text("error"),
  },
  (t) => [index("fetch_runs_course_started_idx").on(t.courseId, t.startedAt)],
);

export const searches = pgTable("searches", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: createdAt(),
  anonymousSessionId: text("anonymous_session_id").notNull(),
  dateFrom: date("date_from").notNull(),
  dateTo: date("date_to").notNull(),
  timeFrom: time("time_from").notNull(),
  timeTo: time("time_to").notNull(),
  players: smallint("players").notNull(),
  holes: smallint("holes"),
  courseIds: uuid("course_ids")
    .array()
    .notNull()
    .default(sql`'{}'::uuid[]`),
  resultCount: integer("result_count").notNull(),
});

/** Counted per course per day rather than one row per impression. */
export const dailyImpressions = pgTable(
  "daily_impressions",
  {
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    impressions: integer("impressions").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.courseId, t.day] })],
);

export const alerts = pgTable("alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: createdAt(),
  /** The golfer's account. Alerts need one, so the email address is already confirmed. */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  contactType: contactTypeEnum("contact_type").notNull(),
  contactValue: text("contact_value").notNull(),
  /** A `SearchParams`: dates, time window, players, holes, courses. Ends after its last date. */
  filters: jsonb("filters").$type<Record<string, unknown>>().notNull(),
  /** `pending` until the email address is confirmed (double opt-in). */
  status: alertStatusEnum("status").notNull().default("pending"),
  manageToken: text("manage_token").notNull().unique(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }),
  /** How the golfer hears about new times. At least one is on. */
  notifyEmail: boolean("notify_email").notNull().default(true),
  notifyPush: boolean("notify_push").notNull().default(false),
});

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    alertId: uuid("alert_id")
      .notNull()
      .references(() => alerts.id, { onDelete: "cascade" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    holes: smallint("holes").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    channel: contactTypeEnum("channel").notNull(),
    /** The signed /go token in the email. Null for baseline rows. */
    clickToken: text("click_token").unique(),
    /** Already showing when the alert was set up, so never emailed. */
    baseline: boolean("baseline").notNull().default(false),
  },
  // "Notify once per matching slot".
  (t) => [
    uniqueIndex("notifications_once_per_slot").on(t.alertId, t.courseId, t.startTime, t.holes),
  ],
);

export const clickEvents = pgTable(
  "click_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: createdAt(),
    anonymousSessionId: text("anonymous_session_id"),
    /** Set when a signed-in golfer clicks, for their "previous visits". Cleared on request. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id),
    startTime: timestamp("start_time", { withTimezone: true }),
    source: clickSourceEnum("source").notNull(),
    notificationId: uuid("notification_id").references(() => notifications.id, {
      onDelete: "set null",
    }),
  },
  (t) => [index("click_events_course_created_idx").on(t.courseId, t.createdAt)],
);

export const clubReports = pgTable("club_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  clubId: uuid("club_id")
    .notNull()
    .references(() => clubs.id),
  dateFrom: date("date_from").notNull(),
  dateTo: date("date_to").notNull(),
  createdAt: createdAt(),
  /** The figures as generated, so a sent report can be reproduced exactly. */
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
});

/* Accounts (Milestone 4). Sign-in is by emailed link; there are no passwords. */

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Stored lower case. */
  email: text("email").notNull().unique(),
  createdAt: createdAt(),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  /** Milestone 31: filled in on bookings. Both optional. */
  name: text("name"),
  /** Australian phone as "+61412345678" (normaliseAuPhone). */
  phone: text("phone"),
});

/** One-use sign-in links. Only a hash of the token is stored. */
export const signInTokens = pgTable(
  "sign_in_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** Where to go after signing in, e.g. back to a search. A path on this site. */
    next: text("next"),
    /** They ticked "Send me BookOn news" (Milestone 27), recorded once the link is used. */
    newsletter: boolean("newsletter").notNull().default(false),
    /**
     * Milestone 31: the 6-digit code sent with the link, hashed with the email. Either one signs
     * in. A "check" code only confirms it's still them on a device that's already signed in.
     */
    codeHash: text("code_hash"),
    purpose: text("purpose", { enum: ["sign-in", "check"] })
      .notNull()
      .default("sign-in"),
    /** Wrong codes tried. The code stops working after a few. */
    attempts: smallint("attempts").notNull().default(0),
  },
  (t) => [index("sign_in_tokens_email_created_idx").on(t.email, t.createdAt)],
);

/** A signed-in device. Only a hash of the cookie value is stored. */
export const userSessions = pgTable("user_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** Milestone 31: "iPhone · Safari", shown on the account page's device list. */
  device: text("device"),
  /** How they signed in: an emailed link, a code or a passkey. */
  method: text("method", { enum: ["link", "code", "passkey"] }),
  /**
   * When they last proved it was them (signing in, a passkey or a fresh code). Refunds and
   * payment settings ask again if this is more than a few minutes old.
   */
  checkedAt: timestamp("checked_at", { withTimezone: true }),
});

/** Milestone 31: passkeys (WebAuthn). Only the public key is stored; the private key never leaves the device. */
export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The credential ID, base64url. */
    credentialId: text("credential_id").notNull().unique(),
    /** COSE public key, base64url. */
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull().default(0),
    transports: text("transports").array(),
    /** "iPhone", "1Password" etc. The golfer can rename it. */
    name: text("name").notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("passkeys_user_idx").on(t.userId)],
);

/** A passkey challenge waiting for the device's answer. One use, a few minutes. */
export const passkeyChallenges = pgTable("passkey_challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  challenge: text("challenge").notNull(),
  /** Adding a passkey or a re-check: the account it's for. Signing in: unknown until answered. */
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose", { enum: ["add", "sign-in", "check"] }).notNull(),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const favourites = pgTable(
  "favourites",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.courseId] })],
);

/*
 * Club events (Milestone 21): competitions and social days a club runs,
 * which golfers enter and pay for on BookOn. No handicaps are collected or
 * worked out. Times are UTC; `date` is the Perth date.
 */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "restrict" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    description: text("description"),
    date: date("date", { mode: "string" }).notNull(),
    holes: smallint("holes").notNull(),
    /** "tees" (tee times at an interval) or "shotgun" (everyone at once, from different holes). */
    startType: text("start_type").notNull(),
    firstStart: timestamp("first_start", { withTimezone: true }).notNull(),
    /** Minutes between tee times. */
    intervalMinutes: smallint("interval_minutes").notNull().default(10),
    /** Tee times go off the 1st and 10th at once. */
    twoTees: boolean("two_tees").notNull().default(false),
    /** 1 individual, 2 pairs, 3 or 4 teams. */
    teamSize: smallint("team_size").notNull(),
    /** Per player. */
    feeCents: integer("fee_cents").notNull(),
    /** Per player for members, who give a member number the club checks. Null: one price. */
    memberFeeCents: integer("member_fee_cents"),
    maxPlayers: smallint("max_players").notNull(),
    entriesClose: timestamp("entries_close", { withTimezone: true }).notNull(),
    /** Open events are listed on BookOn; members-only events are reached by link. */
    open: boolean("open").notNull().default(true),
    /** "open" or "cancelled". */
    status: text("status").notNull().default("open"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelNote: text("cancel_note"),
    startSheetPublishedAt: timestamp("start_sheet_published_at", { withTimezone: true }),
    results: text("results"),
    resultsAt: timestamp("results_at", { withTimezone: true }),
    /** When the club was told entries closed, and when entrants got their reminder. */
    closedNoticeAt: timestamp("closed_notice_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("events_club_idx").on(t.clubId, t.date),
    index("events_status_date_idx").on(t.status, t.date),
  ],
);

export const eventEntryStatusEnum = pgEnum("event_entry_status", [
  /** On the checkout page. Holds the places until checkout_expires_at. */
  "checkout",
  "paid",
  /** Withdrawn by the golfer or the club, with or without a refund. */
  "withdrawn",
  /** The club cancelled the event; refunded. */
  "cancelled",
  /** Left the checkout without paying. */
  "abandoned",
]);

export interface EventPlayer {
  name: string;
  /** Says they're a member, for the members' fee. The club checks the number. */
  memberNumber?: string;
}

export const eventEntries = pgTable(
  "event_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    status: eventEntryStatusEnum("status").notNull().default("checkout"),
    /** The whole team, the person entering first. */
    players: jsonb("players").$type<EventPlayer[]>().notNull(),
    playerCount: smallint("player_count").notNull(),
    contactName: text("contact_name").notNull(),
    /** Lower case. */
    contactEmail: text("contact_email").notNull(),
    contactPhone: text("contact_phone").notNull(),
    note: text("note"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Entry fees for every player, at the event's prices when entered. Goes to the club. */
    feesCents: integer("fees_cents").notNull(),
    /** BookOn's booking fee, once per entry. */
    bookingFeeCents: integer("booking_fee_cents").notNull(),
    manageToken: text("manage_token").notNull().unique(),
    provider: text("provider").notNull(),
    checkoutId: text("checkout_id"),
    checkoutExpiresAt: timestamp("checkout_expires_at", { withTimezone: true }).notNull(),
    paymentId: text("payment_id"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    /** "golfer", "club" or "event" (the club cancelled the event). */
    cancelledBy: text("cancelled_by"),
    refundCents: integer("refund_cents").notNull().default(0),
    /** On the start sheet: which group, from 1. Null until the club makes the start sheet. */
    startGroup: smallint("start_group"),
    createdAt: createdAt(),
  },
  (t) => [
    index("event_entries_event_idx").on(t.eventId),
    index("event_entries_email_idx").on(t.contactEmail),
    index("event_entries_status_idx").on(t.status),
  ],
);

/** Golfers waiting for a place at a full event. Emailed when one frees up. */
export const eventWaitlist = pgTable(
  "event_waitlist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Lower case. */
    email: text("email").notNull(),
    players: smallint("players").notNull(),
    /** When they were last told a place freed up. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("event_waitlist_event_email_idx").on(t.eventId, t.email)],
);

/*
 * Match play (Milestone 22): knockout competitions a club runs over several
 * weeks. Results are as the players report them; no handicaps are kept.
 */
export interface MatchplayRound {
  /** Perth date the round's matches should be played by. */
  playBy: string | null;
}

export const matchplayComps = pgTable(
  "matchplay_comps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "restrict" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    description: text("description"),
    /** 1 singles, 2 pairs. */
    teamSize: smallint("team_size").notNull(),
    /** Golfers can enter on BookOn; otherwise only the club adds entries. */
    onlineEntry: boolean("online_entry").notNull().default(true),
    /** Per player; 0 for free online entry. */
    feeCents: integer("fee_cents").notNull().default(0),
    maxEntries: smallint("max_entries").notNull(),
    entriesClose: timestamp("entries_close", { withTimezone: true }),
    /** Open competitions are listed on BookOn; members-only ones are reached by link. */
    open: boolean("open").notNull().default(true),
    /** "entries" (taking entries), "drawn" (draw made, not published), "playing", "finished", "cancelled". */
    status: text("status").notNull().default("entries"),
    rounds: jsonb("rounds").$type<MatchplayRound[]>().notNull().default([]),
    drawSize: smallint("draw_size"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    winnerEntryId: uuid("winner_entry_id"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelNote: text("cancel_note"),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("matchplay_comps_club_idx").on(t.clubId)],
);

export const matchplayEntryStatusEnum = pgEnum("matchplay_entry_status", [
  /** On the checkout page, for a paid entry. */
  "checkout",
  /** In the competition (paid, free, or added by the club). */
  "entered",
  "withdrawn",
  /** The club cancelled the competition. */
  "cancelled",
  "abandoned",
]);

export interface MatchplayPlayer {
  name: string;
}

export const matchplayEntries = pgTable(
  "matchplay_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    compId: uuid("comp_id")
      .notNull()
      .references(() => matchplayComps.id, { onDelete: "restrict" }),
    status: matchplayEntryStatusEnum("status").notNull().default("entered"),
    players: jsonb("players").$type<MatchplayPlayer[]>().notNull(),
    /** Who opponents contact to arrange the match. */
    contactName: text("contact_name").notNull(),
    /** Lower case. At least one of email and phone. */
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    /** "online" or "club" (typed in by the club). */
    source: text("source").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Optional, set by the club before the draw: 1 is the top seed. */
    seed: smallint("seed"),
    feesCents: integer("fees_cents").notNull().default(0),
    bookingFeeCents: integer("booking_fee_cents").notNull().default(0),
    manageToken: text("manage_token").notNull().unique(),
    provider: text("provider"),
    checkoutId: text("checkout_id"),
    checkoutExpiresAt: timestamp("checkout_expires_at", { withTimezone: true }),
    paymentId: text("payment_id"),
    enteredAt: timestamp("entered_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: text("cancelled_by"),
    refundCents: integer("refund_cents").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("matchplay_entries_comp_idx").on(t.compId)],
);

export const matchplayMatches = pgTable(
  "matchplay_matches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    compId: uuid("comp_id")
      .notNull()
      .references(() => matchplayComps.id, { onDelete: "cascade" }),
    /** From 1. */
    round: smallint("round").notNull(),
    /** Position in the round, from 0. */
    slot: smallint("slot").notNull(),
    entryA: uuid("entry_a").references(() => matchplayEntries.id),
    entryB: uuid("entry_b").references(() => matchplayEntries.id),
    /**
     * "waiting" (a side isn't known yet), "to-play", "reported" (by one side,
     * the other can dispute until dispute_by), "disputed" (the club decides),
     * "done".
     */
    status: text("status").notNull().default("waiting"),
    winnerEntryId: uuid("winner_entry_id").references(() => matchplayEntries.id),
    /** As reported: "3&2", "1 up", "19th". Or "Bye" or "Walkover". */
    score: text("score"),
    reportedBy: uuid("reported_by").references(() => matchplayEntries.id),
    reportedAt: timestamp("reported_at", { withTimezone: true }),
    disputeBy: timestamp("dispute_by", { withTimezone: true }),
    disputeNote: text("dispute_note"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    overdueNoticeAt: timestamp("overdue_notice_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("matchplay_matches_slot_idx").on(t.compId, t.round, t.slot)],
);

/** A signed-in golfer's rating of a course, 1 to 5 stars (Milestone 20). One per golfer per course. */
export const courseRatings = pgTable(
  "course_ratings",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    stars: smallint("stars").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.courseId] }),
    index("course_ratings_course_idx").on(t.courseId),
    check("course_ratings_stars_check", sql`${t.stars} between 1 and 5`),
  ],
);

/** Emails "sent" in development, shown at /dev/outbox instead of going out. */
export const outboxEmails = pgTable("outbox_emails", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: createdAt(),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  text: text("text").notNull(),
  html: text("html").notNull(),
});

/** A device (browser or installed app) that agreed to push notifications. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    /** The push service URL for this device. */
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** To tell devices apart on the account page, e.g. "iPhone" or "Chrome on Mac". */
    deviceLabel: text("device_label"),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/** Small values the app keeps for itself, such as development push keys. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* Club onboarding (Milestone 7). */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const clubApplicationStatusEnum = pgEnum("club_application_status", [
  /** Being filled in. The club can come back to it with its private link. */
  "draft",
  /** Sent to BookOn, waiting for review. */
  "submitted",
  "approved",
  "declined",
  "withdrawn",
]);

export const paymentsInterestEnum = pgEnum("payments_interest", ["yes", "maybe", "no"]);

/**
 * A club signing up. The answers that aren't prices or photos live in
 * `details` (typed as ClubApplicationDetails in clubs.ts); once approved,
 * they are copied into clubs and courses.
 */
export const clubApplications = pgTable(
  "club_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    status: clubApplicationStatusEnum("status").notNull().default("draft"),
    /** Hash of the private link the club uses to come back. */
    resumeTokenHash: text("resume_token_hash").notNull().unique(),
    clubName: text("club_name").notNull(),
    contactName: text("contact_name").notNull(),
    contactEmail: text("contact_email").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    /** Each approval the club gave: what it said, who gave it and when. */
    consents: jsonb("consents").$type<Record<string, unknown>>().notNull().default({}),
    paymentsInterest: paymentsInterestEnum("payments_interest"),
    /** The club this became, once approved. */
    clubId: uuid("club_id").references(() => clubs.id),
    reviewNotes: text("review_notes"),
  },
  (t) => [index("club_applications_email_idx").on(t.contactEmail, t.createdAt)],
);

export const rateCategoryEnum = pgEnum("rate_category", [
  "green_fee",
  "cart",
  "club_hire",
  "trolley",
  "range",
  "deal",
  "membership",
  "other",
]);
export const rateDaysEnum = pgEnum("rate_days", [
  "any",
  /** Monday to Friday. */
  "weekday",
  "weekend",
  "public_holiday",
  /** The days in `days_of_week`. */
  "custom",
  /** WA school holidays (Milestone 30), from the WA calendar in Admin, Settings. */
  "school_holiday",
]);
export const ratePlayerEnum = pgEnum("rate_player", [
  "any",
  "adult",
  "senior",
  "concession",
  "junior",
  "student",
  "member_guest",
]);
export const rateUnitEnum = pgEnum("rate_unit", [
  "per_player",
  "per_cart",
  "per_set",
  "per_group",
  "per_item",
]);

/**
 * A club's price list: green fees, carts, club hire, deals and so on, with
 * when each applies. Structured so BookOn can quote and one day take payment.
 */
export const clubRates = pgTable(
  "club_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id").references(() => clubApplications.id, {
      onDelete: "cascade",
    }),
    clubId: uuid("club_id").references(() => clubs.id),
    /** Null when it applies at every course the club has. */
    courseName: text("course_name"),
    sort: smallint("sort").notNull().default(0),
    category: rateCategoryEnum("category").notNull(),
    name: text("name").notNull(),
    /** 9 or 18, or null when holes don't matter (club hire, a deal). */
    holes: smallint("holes"),
    days: rateDaysEnum("days").notNull().default("any"),
    /** For `custom` days: 1 = Monday … 7 = Sunday. */
    daysOfWeek: smallint("days_of_week").array(),
    /** Perth times, e.g. twilight from 15:00. */
    timeFrom: time("time_from"),
    timeTo: time("time_to"),
    player: ratePlayerEnum("player").notNull().default("any"),
    priceCents: integer("price_cents").notNull(),
    unit: rateUnitEnum("unit").notNull().default("per_player"),
    gstIncluded: boolean("gst_included").notNull().default(true),
    /** Seasonal prices and deals: Perth dates, inclusive. */
    validFrom: date("valid_from"),
    validTo: date("valid_to"),
    notes: text("notes"),
  },
  (t) => [index("club_rates_application_idx").on(t.applicationId, t.sort)],
);

export const photoStatusEnum = pgEnum("photo_status", ["pending", "approved", "declined"]);

/** Photos a club uploaded. Shown on the site only once BookOn approves them. */
export const clubPhotos = pgTable(
  "club_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Uploaded while signing up. */
    applicationId: uuid("application_id").references(() => clubApplications.id, {
      onDelete: "cascade",
    }),
    /** The club it belongs to, once the club is live (or uploaded from the club's login). */
    clubId: uuid("club_id").references(() => clubs.id, { onDelete: "cascade" }),
    /** The course it shows, once approved. */
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    status: photoStatusEnum("status").notNull().default("pending"),
    contentType: text("content_type").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /** Resized, re-encoded and stripped of location data before saving. */
    data: bytea("data").notNull(),
    caption: text("caption"),
    credit: text("credit"),
    /** The club confirmed it owns the photo or may share it. */
    rightsConfirmedBy: text("rights_confirmed_by").notNull(),
  },
  (t) => [
    index("club_photos_application_idx").on(t.applicationId),
    index("club_photos_course_idx").on(t.courseId, t.status),
  ],
);

/* Admin and club logins (Milestone 8). */

export const clubRoleEnum = pgEnum("club_role", ["owner", "staff"]);

/**
 * Who can sign in to a club's login. Keyed by email, so a person can be
 * added before they've ever signed in: signing in with that email is enough.
 */
export const clubMembers = pgTable(
  "club_members",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    /** Stored lower case. */
    email: text("email").notNull(),
    role: clubRoleEnum("role").notNull().default("staff"),
    addedBy: text("added_by"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.clubId, t.email] }),
    index("club_members_email_idx").on(t.email),
  ],
);

export const changeRequestStatusEnum = pgEnum("change_request_status", [
  "pending",
  "approved",
  "declined",
]);

/** Changes a club asked for that BookOn checks first, such as a new booking page. */
export const changeRequests = pgTable(
  "change_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    value: text("value").notNull(),
    requestedBy: text("requested_by").notNull(),
    createdAt: createdAt(),
    status: changeRequestStatusEnum("status").notNull().default("pending"),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [index("change_requests_status_idx").on(t.status, t.createdAt)],
);

/** Who changed what and when, by admins and clubs. */
export const changeLog = pgTable(
  "change_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor").notNull(),
    actorRole: text("actor_role").notNull(),
    clubId: uuid("club_id").references(() => clubs.id, { onDelete: "set null" }),
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("change_log_at_idx").on(t.at), index("change_log_club_idx").on(t.clubId, t.at)],
);

/* Sharing (Milestone 9). A frozen copy of the times a golfer saw, for a link they send mates. */

export const sharedSearches = pgTable(
  "shared_searches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The unguessable part of the link, /s/<code>. */
    code: text("code").notNull().unique(),
    createdAt: createdAt(),
    /** A week after the last play date. Expired shares are deleted by the worker. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** Only to limit how many shares one visitor makes. Never shown. */
    anonymousSessionId: text("anonymous_session_id"),
    /** The search, as /search?<query>, for "See latest times". */
    query: text("query").notNull(),
    params: jsonb("params").$type<SearchParams>().notNull(),
    courses: jsonb("courses").$type<SharedCourse[]>().notNull(),
    totalTeeTimes: integer("total_tee_times").notNull(),
  },
  (t) => [
    index("shared_searches_expires_idx").on(t.expiresAt),
    index("shared_searches_session_idx").on(t.anonymousSessionId, t.createdAt),
  ],
);

/* Weather (Milestone 10). The latest MET Norway forecast for each course, fetched by the worker. */

export const weatherForecasts = pgTable("weather_forecasts", {
  courseId: uuid("course_id")
    .primaryKey()
    .references(() => courses.id, { onDelete: "cascade" }),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
  /** MET Norway's Expires header: don't ask again before this. */
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /** MET Norway's Last-Modified header, sent back as If-Modified-Since. */
  lastModified: text("last_modified"),
  hours: jsonb("hours").$type<WeatherHour[]>().notNull(),
});

/*
 * Unbooked tee times (Milestone 13). A tee time is recorded here when it was
 * still free in a check within the hour before it started. Golf courses
 * only; admins see the totals in Reports.
 */
export const unbookedSlots = pgTable(
  "unbooked_slots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    /** Perth date. */
    playDate: date("play_date").notNull(),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    holes: smallint("holes").notNull(),
    layout: text("layout"),
    /** Player spots still empty. */
    spotsLeft: smallint("spots_left").notNull(),
    /** Per player, when the club shows a price. */
    priceCents: integer("price_cents"),
    /** The last check that saw it free. */
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("unbooked_slots_once").on(
      t.courseId,
      t.startTime,
      t.holes,
      sql`coalesce(${t.layout}, '')`,
    ),
    index("unbooked_slots_date_idx").on(t.playDate),
  ],
);

/*
 * Analytics (Milestone 23): BookOn's own, with no outside service. Visitors
 * are the anonymous `bookon_sid` cookie; no IP addresses are kept, and
 * private links are stored without their tokens. Kept for
 * ANALYTICS_KEEP_MONTHS, then deleted.
 */

export const pageViews = pgTable(
  "page_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    visitorId: text("visitor_id").notNull(),
    /** A visit ends after VISIT_MINUTES with no page views. */
    visitId: uuid("visit_id").notNull(),
    /** First page of the visit. */
    entry: boolean("entry").notNull().default(false),
    path: text("path").notNull(),
    section: text("section").notNull(),
    /** Where the visit came from; set on its first page only. */
    channel: text("channel"),
    source: text("source"),
    referrerHost: text("referrer_host"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    device: text("device").notNull(),
    browser: text("browser").notNull(),
    os: text("os").notNull(),
    /** Opened from the installed app (home screen). */
    app: boolean("app").notNull().default(false),
    signedIn: boolean("signed_in").notNull().default(false),
    country: text("country"),
    region: text("region"),
    city: text("city"),
    /** Time the page was on screen, sent when the visitor leaves it. */
    durationMs: integer("duration_ms"),
  },
  (t) => [
    index("page_views_at_idx").on(t.at),
    index("page_views_visitor_idx").on(t.visitorId, t.at),
    index("page_views_visit_idx").on(t.visitId),
  ],
);

/** Things visitors do that aren't page views: sorting, filtering, sharing, installing. */
export const analyticsEvents = pgTable(
  "analytics_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    visitorId: text("visitor_id").notNull(),
    name: text("name").notNull(),
    section: text("section"),
    /** A short label, like the sort chosen. */
    label: text("label"),
  },
  (t) => [index("analytics_events_name_idx").on(t.name, t.at)],
);

/** Real loading times from visitors' browsers (Core Web Vitals). */
export const webVitals = pgTable(
  "web_vitals",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    section: text("section").notNull(),
    metric: text("metric").notNull(),
    value: doublePrecision("value").notNull(),
    device: text("device").notNull(),
  },
  (t) => [index("web_vitals_at_idx").on(t.at)],
);

/*
 * BookOn News (Milestone 24): articles written by the admin, or by authors
 * and approved by the admin. Article text is in BookOn's small formatting
 * language (packages/core/src/news.ts), never HTML.
 */

export const articleStatusEnum = pgEnum("article_status", [
  "draft",
  /** Sent in by an author, waiting for the admin. */
  "review",
  /** Live from publish_at (scheduled if that's still to come). */
  "published",
]);

/** People the admin lets write news. They can't publish; the admin approves. */
export const authors = pgTable("authors", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** As shown on their articles. */
  name: text("name").notNull(),
  bio: text("bio"),
  createdAt: createdAt(),
  grantedBy: text("granted_by").notNull(),
});

export const articles = pgTable(
  "articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    body: text("body").notNull(),
    category: text("category"),
    /** An uploaded picture, or a course's drawn art (its slug), for the top of the article. */
    coverPhotoId: uuid("cover_photo_id"),
    coverArt: text("cover_art"),
    coverAlt: text("cover_alt"),
    status: articleStatusEnum("status").notNull().default("draft"),
    publishAt: timestamp("publish_at", { withTimezone: true }),
    /** Who wrote it. The name stays if the account is deleted. */
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    /** The admin's note when sending an author's article back. */
    reviewNote: text("review_note"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
    /** An example article, removed with "Remove all samples". */
    sample: boolean("sample").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("articles_status_idx").on(t.status, t.publishAt),
    index("articles_author_idx").on(t.authorId),
  ],
);

/** Pictures for articles, resized and stripped of hidden details (like where they were taken). */
export const articlePhotos = pgTable("article_photos", {
  id: uuid("id").primaryKey().defaultRandom(),
  uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  contentType: text("content_type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  data: bytea("data").notNull(),
  /** Who confirmed BookOn may use it. */
  rightsConfirmedBy: text("rights_confirmed_by").notNull(),
});

/**
 * Who asked for BookOn's newsletter (Milestone 27), with proof of consent as
 * the Spam Act asks: when, where on the site and the words they agreed to.
 * Unsubscribed people stay, so they're never added back by mistake. The
 * worker copies each change to Mailchimp when it's set up.
 */
export const newsletterSubscribers = pgTable(
  "newsletter_subscribers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stored lower case. */
    email: text("email").notNull().unique(),
    status: text("status", { enum: ["subscribed", "unsubscribed"] }).notNull(),
    /** Where they ticked the box: signin, account, event, matchplay, mailchimp (lesson and group-session before Milestone 29). */
    source: text("source").notNull(),
    consentText: text("consent_text").notNull(),
    consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    /** How they left: account, mailchimp, account-deleted. */
    unsubscribedVia: text("unsubscribed_via"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    /** When Mailchimp last got this status; behind updatedAt means it's waiting to go. */
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    syncError: text("sync_error"),
  },
  (t) => [index("newsletter_subscribers_status_idx").on(t.status)],
);

/*
 * The BookOn tee sheet (Milestone 30): a club's own tee times, run by its
 * staff. Dates and times are Perth's (`date`, "06:00"); `start_time` is UTC.
 */

/** One course's tee sheet settings: its weekly pattern and how times work. */
export const teeSheets = pgTable("tee_sheets", {
  courseId: uuid("course_id")
    .primaryKey()
    .references(() => courses.id, { onDelete: "cascade" }),
  clubId: uuid("club_id")
    .notNull()
    .references(() => clubs.id, { onDelete: "cascade" }),
  settings: jsonb("settings").$type<TeeSheetSettings>().notNull(),
  updatedBy: text("updated_by").notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const teeBlockKindEnum = pgEnum("tee_block_kind", [
  "competition",
  "maintenance",
  "members",
  "closed",
  "other",
]);

/** Times nobody can book on a date: a competition, maintenance, members only, or closed. */
export const teeBlocks = pgTable(
  "tee_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    /** Null for the whole day. */
    timeFrom: text("time_from"),
    timeTo: text("time_to"),
    /** 1 or 10, or null for both tees. */
    tee: smallint("tee"),
    kind: teeBlockKindEnum("kind").$type<BlockKind>().notNull(),
    note: text("note"),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("tee_blocks_course_date_idx").on(t.courseId, t.date)],
);

/**
 * "held" keeps a golfer's spots while they pay online (Milestone 31), then becomes "booked" once
 * paid, or "abandoned" if they leave or the hold runs out.
 */
export const teeBookingStatusEnum = pgEnum("tee_booking_status", [
  "booked",
  "cancelled",
  "held",
  "abandoned",
]);
/** Who made the booking: club staff now; golfers online from Milestone 31. */
export const teeBookingSourceEnum = pgEnum("tee_booking_source", ["staff", "online"]);

/** A group on the tee sheet. */
export const teeBookings = pgTable(
  "tee_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    playDate: date("play_date", { mode: "string" }).notNull(),
    /** Perth wall-clock time, "06:00", as on the sheet. */
    time: text("time").notNull(),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    tee: smallint("tee").notNull().default(1),
    holes: smallint("holes").notNull(),
    players: smallint("players").notNull(),
    /** The person the booking is under. */
    name: text("name").notNull(),
    /** The others in the group, if given. */
    otherNames: text("other_names"),
    phone: text("phone"),
    email: text("email"),
    notes: text("notes"),
    source: teeBookingSourceEnum("source").notNull().default("staff"),
    status: teeBookingStatusEnum("status").notNull().default("booked"),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
    checkedInBy: text("checked_in_by"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: text("cancelled_by"),
    createdBy: text("created_by").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /* Paying online (Milestone 31). */
    /** The golfer's link to see and cancel their booking. Online bookings only. */
    manageToken: text("manage_token").unique(),
    /** The golfer's account, if they were signed in. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** Spots are held until then while the golfer pays. */
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    /** Each kind of player and their green fee (PriceLine[]). */
    priceLines: jsonb("price_lines").$type<PriceLine[]>(),
    provider: text("provider", { enum: ["stripe", "practice"] }),
    checkoutId: text("checkout_id").unique(),
    paymentId: text("payment_id"),
    /** What the golfer paid online, and how much has been given back. */
    paidCents: integer("paid_cents").notNull().default(0),
    refundCents: integer("refund_cents").notNull().default(0),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** A full refund if they cancel before this; after it, it's the club's call. */
    freeCancelUntil: timestamp("free_cancel_until", { withTimezone: true }),
    /** Staff ticked "Paid at the counter" (a phone booking or walk-in). No money moves in BookOn. */
    counterPaidAt: timestamp("counter_paid_at", { withTimezone: true }),
    counterPaidBy: text("counter_paid_by"),
    /* Splitting the green fees (Milestone 32). */
    /**
     * Set while the booking is reserved: on the sheet but not fully paid. Partners pay by then,
     * or the rest goes on the booker's card. Cleared once it's paid (confirmed).
     */
    payBy: timestamp("pay_by", { withTimezone: true }),
    /** Green fees counted towards the booking: what was paid, less anything over the total. */
    appliedCents: integer("applied_cents").notNull().default(0),
    /** The playing partners' link to pay their share. */
    shareToken: text("share_token").unique(),
    /** Partners the booker asked us to email the link to. */
    partnerEmails: jsonb("partner_emails").$type<string[]>().notNull().default([]),
    /** The booker's card, kept for this booking only, to charge whatever's left at the deadline. */
    cardCustomerId: text("card_customer_id"),
    cardId: text("card_id"),
    remindedAt: timestamp("reminded_at", { withTimezone: true }),
    /** The card was declined at the deadline; `payBy` then gives the booker 12 more hours. */
    cardDeclinedAt: timestamp("card_declined_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [
    index("tee_bookings_course_date_idx").on(t.courseId, t.playDate),
    index("tee_bookings_pay_by_idx").on(t.payBy),
    index("tee_bookings_club_paid_idx").on(t.clubId, t.paidAt),
    index("tee_bookings_user_idx").on(t.userId),
    check("tee_bookings_refund_check", sql`${t.refundCents} between 0 and ${t.paidCents}`),
    check("tee_bookings_players_check", sql`${t.players} between 1 and 5`),
    check("tee_bookings_holes_check", sql`${t.holes} in (9, 18)`),
  ],
);

/**
 * Each card payment towards an online tee booking (Milestone 32): the booker's, each playing
 * partner's, and the charge to the booker's saved card at the deadline. Reports count each on
 * the day it was paid.
 */
export const teePayments = pgTable(
  "tee_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => teeBookings.id, { onDelete: "cascade" }),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    /** booker: the first payment. partner: by the share link. card: the booker's saved card. */
    role: text("role", { enum: ["booker", "partner", "card"] }).notNull(),
    name: text("name").notNull(),
    email: text("email"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** checkout: waiting on the card. paid: money taken. abandoned: never paid. */
    status: text("status", { enum: ["checkout", "paid", "abandoned"] })
      .notNull()
      .default("checkout"),
    amountCents: integer("amount_cents").notNull(),
    /** How much of it counted towards the booking; the rest was given straight back. */
    appliedCents: integer("applied_cents").notNull().default(0),
    refundCents: integer("refund_cents").notNull().default(0),
    provider: text("provider", { enum: ["stripe", "practice"] }).notNull(),
    checkoutId: text("checkout_id").unique(),
    paymentId: text("payment_id"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("tee_payments_booking_idx").on(t.bookingId),
    index("tee_payments_club_paid_idx").on(t.clubId, t.paidAt),
    check("tee_payments_amount_check", sql`${t.amountCents} > 0`),
    check(
      "tee_payments_refund_check",
      sql`${t.refundCents} between 0 and ${t.amountCents} and ${t.appliedCents} between 0 and ${t.amountCents}`,
    ),
  ],
);

/** Money given back on an online tee booking (Milestone 31): in full or part, with why. */
export const teeRefunds = pgTable(
  "tee_refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => teeBookings.id, { onDelete: "cascade" }),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    amountCents: integer("amount_cents").notNull(),
    reason: text("reason").notNull(),
    /** The golfer ("golfer"), or the staff member's email. */
    by: text("by").notNull(),
    /** The payment it came off (Milestone 32). */
    paymentRowId: uuid("payment_row_id").references(() => teePayments.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("tee_refunds_club_created_idx").on(t.clubId, t.createdAt),
    check("tee_refunds_amount_check", sql`${t.amountCents} > 0`),
  ],
);
