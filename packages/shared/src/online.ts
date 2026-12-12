/** Online tests: students solve a test on a phone, the score is counted on the server. */
import type { OnlineQuestion } from './test-generator.js';

/** At most this many tests per teacher and attempts per test. */
export const MAX_ONLINE_TESTS = 200;
export const MAX_ONLINE_ATTEMPTS = 2000;

export interface OnlineTestDTO {
  id: string;
  title: string;
  /** The link part: /t/<token>. */
  token: string;
  questions: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  timeLimitMin: number | null;
  showAnswers: boolean;
  open: boolean;
  attempts: number;
  /** Mean score of finished attempts, 0..1, or null. */
  average: number | null;
  createdAt: string;
}

export interface OnlineAttemptDTO {
  id: string;
  name: string;
  score: number | null;
  total: number;
  startedAt: string;
  finishedAt: string | null;
  late: boolean;
}

export interface OnlineResultsDTO {
  test: OnlineTestDTO;
  attempts: OnlineAttemptDTO[];
  /** Per question of the bank order: its start and how many answered it right of those who finished. */
  questions: Array<{ text: string; right: number; answered: number }>;
}

/** What a student gets when starting (or coming back to) an attempt. */
export interface OnlineAttemptStart {
  attemptId: string;
  secret: string;
  title: string;
  name: string;
  questions: OnlineQuestion[];
  timeLimitMin: number | null;
  startedAt: string;
  /** Set when the attempt is already finished. */
  result: OnlineResult | null;
}

export interface OnlineResult {
  score: number;
  total: number;
  late: boolean;
  /** When the teacher shows answers: the right option and the chosen one of each question. */
  answers: Array<{ right: number; chosen: number | null }> | null;
}
