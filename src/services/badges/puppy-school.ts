// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Puppy School as the Account page's Profile shows it (James, 2026-12-29: "on profile, include details about courses
 * under way"): its lessons, which are done and when, and what the next one is about. The lessons themselves are pages
 * on dbmn.io (the private repo's website/_puppy_school): their titles, goals and times are repeated here in a few words,
 * so change both together. What is done comes from the server (get_my_badges), never from here.
 */
import type { DbmnBadgeResponse } from '../../types/dbmn-badges';

export interface CourseLesson {
    title: string;
    /** What it is about, in one line. */
    about: string;
    minutes: number;
    done: boolean;
    /** ISO timestamp, once its badge is earned. */
    doneAt: string | null;
}

export interface CourseProgress {
    title: string;
    lessons: CourseLesson[];
    /** Place in `lessons` of the one to do next; null once all are done. */
    next: number | null;
    /** ISO timestamp, once graduated. */
    graduatedAt: string | null;
}

const LESSONS: Array<Pick<CourseLesson, 'title' | 'about' | 'minutes'> & { id: string }> = [
    { id: 'lesson_1', title: 'First Contact', about: 'Connect to the practice API and run your first requests.', minutes: 10 },
    { id: 'lesson_2', title: 'The Big Load', about: 'Load 67,000 records, then do it far more efficiently.', minutes: 15 },
    { id: 'lesson_3', title: 'Handling Errors', about: 'Break a load on purpose, fix the data and reprocess what failed.', minutes: 20 },
    { id: 'lesson_4', title: 'Reporting', about: 'Turn a nested API response into the exact spreadsheet somebody asked for.', minutes: 20 },
    { id: 'lesson_5', title: 'Your Own Template', about: 'Build an endpoint and a nested load from scratch.', minutes: 25 }
];

/** `state` null (never synced): the course, not started. */
export function puppySchoolCourse(state: DbmnBadgeResponse | null): CourseProgress {
    const completed = new Set(state?.puppySchool.completed ?? []);
    const earnedAt = new Map((state?.badges ?? []).map(b => [b.id, b.earnedAt]));
    const lessons = LESSONS.map(({ id, ...lesson }) => ({ ...lesson, done: completed.has(id), doneAt: earnedAt.get(`ps_${id}`) ?? null }));
    const next = lessons.findIndex(l => !l.done);
    return { title: 'Puppy School', lessons, next: next < 0 ? null : next, graduatedAt: state?.puppySchool.graduatedAt ?? null };
}
