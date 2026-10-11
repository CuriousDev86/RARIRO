/**
 * Admin end of a trip: Close as history vs Delete.
 * Close completes Live (and remaining Accepted) so the job stays on Past jobs.
 * Delete wipes the trip even if Live — it must not become Past jobs.
 */
import { describe, expect, it } from "vitest";
import {
  AssignmentStatus,
  assignmentStatusAfterCloseAsHistory,
  canAdminDeleteTrip,
  canCloseTripAsHistory,
  canDiscardIncompleteTrip,
  crewAfterCloseAsHistory,
  crewFullyCompleted,
  isClosedHistoryTrip,
  isPastJobAssignmentStatus,
  PAST_JOB_ASSIGNMENT_STATUSES,
  TripStatus,
} from "../src";

describe("admin close as history", () => {
  it("completes every live and accepted seat so the trip is Past jobs", () => {
    const crew = [
      { status: AssignmentStatus.Live },
      { status: AssignmentStatus.Live },
      { status: AssignmentStatus.Accepted },
      { status: AssignmentStatus.Completed },
      { status: AssignmentStatus.Forfeited },
    ];
    expect(canCloseTripAsHistory(crew).ok).toBe(true);
    const after = crewAfterCloseAsHistory(crew);
    expect(after.map((a) => a.status)).toEqual([
      AssignmentStatus.Completed,
      AssignmentStatus.Completed,
      AssignmentStatus.Completed,
      AssignmentStatus.Completed,
      AssignmentStatus.Forfeited,
    ]);
    expect(after.every((a) => isPastJobAssignmentStatus(a.status))).toBe(true);
    expect(crewFullyCompleted(after)).toBe(true);
    expect(isClosedHistoryTrip({ status: TripStatus.Closed }, after)).toBe(true);
    expect(isClosedHistoryTrip({ status: TripStatus.Closed }, crew)).toBe(false);
  });

  it("does not forfeit anyone when closing, and leaves released seats off Past jobs", () => {
    expect(assignmentStatusAfterCloseAsHistory(AssignmentStatus.Released)).toBe(AssignmentStatus.Released);
    expect(isPastJobAssignmentStatus(AssignmentStatus.Released)).toBe(false);
    expect(isPastJobAssignmentStatus(AssignmentStatus.Live)).toBe(false);
  });
});

describe("admin delete trip", () => {
  it("allows delete while seats are live so the trip is removed, not saved as Past jobs", () => {
    const liveCrew = [{ status: AssignmentStatus.Live }, { status: AssignmentStatus.Accepted }];
    expect(canAdminDeleteTrip(liveCrew).ok).toBe(true);
    expect(liveCrew.every((a) => isPastJobAssignmentStatus(a.status))).toBe(false);
    expect(PAST_JOB_ASSIGNMENT_STATUSES).toEqual([AssignmentStatus.Completed, AssignmentStatus.Forfeited]);
    expect(canDiscardIncompleteTrip(liveCrew).ok).toBe(false);
    expect(canDiscardIncompleteTrip([{ status: AssignmentStatus.PendingAccept }]).ok).toBe(true);
  });
});
