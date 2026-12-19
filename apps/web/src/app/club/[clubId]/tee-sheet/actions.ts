"use server";

import { notFound, redirect } from "next/navigation";
import {
  addTeeBlocks,
  addTeeBooking,
  cancelTeeBooking,
  editTeeBooking,
  removeTeeBlock,
  saveTeeSheet,
  setTeeBookingCheckedIn,
  teeBookingById,
  teeSheetCourses,
} from "@bookon/db";
import type { FormProblem } from "@/components/tee-sheet/action-form";
import { requireClub } from "@/lib/access";
import { clubSheetHref, readBlockForm, readBookingForm, readWeekForm } from "@/lib/club-sheet";
import { getDb } from "@/lib/db";

/**
 * The club's tee sheet (Milestone 30). Every action checks the signed-in
 * person is on the club's team, and that the course or booking is the club's.
 * Setup is for the club's owner; staff run the day sheet and blocks.
 *
 * Nothing here revalidates or redirects to the day sheet: the browser loads
 * it in full afterwards (docs/m30-review.md). The pages are dynamic, so each
 * load reads the sheet fresh.
 */

const field = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

async function teamCourse(form: FormData) {
  const clubId = field(form, "clubId");
  const access = await requireClub(clubId, `/club/${clubId}/tee-sheet`);
  const course = (await teeSheetCourses(getDb(), access.club.id)).find(
    (c) => c.id === field(form, "courseId"),
  );
  if (!course) notFound();
  return { ...access, course };
}

async function teamBooking(form: FormData) {
  const clubId = field(form, "clubId");
  const access = await requireClub(clubId, `/club/${clubId}/tee-sheet`);
  const booking = await teeBookingById(getDb(), field(form, "bookingId"));
  if (!booking || booking.clubId !== access.club.id) notFound();
  return { ...access, booking };
}

/* Setup: owners only. */

export async function saveTeeSheetSetup(_: FormProblem, form: FormData): Promise<FormProblem> {
  const { club, course, role, actor } = await teamCourse(form);
  if (role !== "owner") return { problem: "Only the club's owner can change the tee sheet setup." };
  const result = await saveTeeSheet(getDb(), {
    clubId: club.id,
    courseId: course.id,
    actor,
    settings: {
      intervalMinutes: Number(field(form, "intervalMinutes")),
      playersPerTime: Number(field(form, "playersPerTime")),
      openDaysAhead: Number(field(form, "openDaysAhead")),
      crossoverMinutes: Number(field(form, "crossoverMinutes")),
      week: readWeekForm(form),
    },
  });
  if ("problems" in result) return { problem: result.problems.join(" ") };
  return { problem: null, goTo: `/club/${club.id}/tee-sheet/setup?course=${course.id}&saved=1` };
}

/* Bookings: the whole team. */

export async function addStaffBooking(_: FormProblem, form: FormData): Promise<FormProblem> {
  const { club, course, actor } = await teamCourse(form);
  const input = readBookingForm(form);
  const result = await addTeeBooking(
    getDb(),
    { ...input, clubId: club.id, courseId: course.id },
    actor,
  );
  if ("problem" in result) return { problem: result.problem };
  return {
    problem: null,
    goTo: clubSheetHref(club.id, course.id, input.date, { booked: "1" }, input),
  };
}

export async function saveStaffBooking(_: FormProblem, form: FormData): Promise<FormProblem> {
  const { club, booking, actor } = await teamBooking(form);
  const result = await editTeeBooking(getDb(), booking.id, readBookingForm(form), actor);
  if ("problem" in result) return { problem: result.problem };
  return { problem: null, goTo: `/club/${club.id}/tee-sheet/bookings/${booking.id}?saved=1` };
}

export async function cancelStaffBooking(_: FormProblem, form: FormData): Promise<FormProblem> {
  const { club, booking, actor } = await teamBooking(form);
  if (form.get("confirm") !== "1") return { problem: "Tick the box to confirm." };
  // Paid online (Milestone 31): cancel with or without a refund instead (money-actions.ts).
  if (booking.paymentId)
    return { problem: "This was paid online. Use one of the cancel options below." };
  const cancelled = await cancelTeeBooking(getDb(), booking.id, actor);
  if (!cancelled) return { problem: "That booking was already cancelled." };
  return {
    problem: null,
    goTo: clubSheetHref(club.id, booking.courseId, booking.playDate, { cancelled: "1" }, booking),
  };
}

/** On the day sheet, the page loads itself again afterwards; elsewhere, back to the booking. */
async function checkIn(form: FormData, here: boolean) {
  const { club, booking, actor } = await teamBooking(form);
  await setTeeBookingCheckedIn(getDb(), booking.id, here, actor);
  if (field(form, "back") !== "sheet")
    redirect(`/club/${club.id}/tee-sheet/bookings/${booking.id}`);
}

export async function checkInBooking(form: FormData) {
  await checkIn(form, true);
}

export async function undoCheckIn(form: FormData) {
  await checkIn(form, false);
}

/* Blocks: the whole team. */

export async function addBlock(_: FormProblem, form: FormData): Promise<FormProblem> {
  const { club, course, actor } = await teamCourse(form);
  const result = await addTeeBlocks(
    getDb(),
    { ...readBlockForm(form), courseId: course.id },
    actor,
  );
  if ("problem" in result) return { problem: result.problem };
  return {
    problem: null,
    goTo: `/club/${club.id}/tee-sheet/blocks?course=${course.id}&added=${result.added}`,
  };
}

export async function removeBlock(form: FormData) {
  const { club, course, actor } = await teamCourse(form);
  await removeTeeBlock(getDb(), course.id, field(form, "blockId"), actor);
  redirect(`/club/${club.id}/tee-sheet/blocks?course=${course.id}&removed=1`);
}
