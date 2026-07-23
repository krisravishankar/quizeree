// Timer state for a quiz room, returned by GET /api/quizrooms/{roomCode}/GetRoomState
// (issue #6). Drives which timer mode the gameplay UI uses and, in
// creator-controlled mode, which question is currently active.

export type TimerMode = 'self_paced' | 'creator_controlled';

export interface IRoomState {
    timerMode: TimerMode;
    questionDurationSeconds: number;
    currentQuestionIndex: number | null;
    currentQuestionStartedAtUtc: string | null;
    startedAtUtc: string | null;
    stoppedAtUtc: string | null;
    isActive: boolean;
}
