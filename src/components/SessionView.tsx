import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Play, Pause, Check, Plus, Minus, BookOpen, Pencil, Video, X, Trash2, SkipForward, Undo2, ListPlus, TrendingUp } from 'lucide-react';
import type { Program, Activity, Session, ActivityLog, SetLog, Exercise, RoutineEntry, BalletSection, TrackingType } from '../types';
import { BalletGlossary } from './BalletGlossary';
import { RoutineBuilder } from './RoutineBuilder';
import { ExerciseReferencePopover } from './ExerciseReferencePopover';
import { ExercisePicker } from './ExercisePicker';
import { ExerciseCues } from './ExerciseCues';
import { PastNotes } from './PastNotes';
import { getBaseExerciseId } from '../utils/exerciseId';
import { activityFrom, buildCatalog, exerciseKey, isSameExercise, searchExercises } from '../utils/exerciseCatalog';
import { sanitizeWeightInput, parseWeight, formatWeight, formatSetWeight } from '../utils/weight';
import { findExercise } from '../utils/exercises';
import { pastLogs, suggestSet, type History } from '../utils/exerciseHistory';
import { shortDate } from '../utils/date';
import { describeTarget, targetOf, workoutOf } from '../utils/workouts';
import { logger } from '../utils/logger';
import { workoutEnd, durationMinutes, hasResult } from '../utils/session';

interface SessionViewProps {
  program: Program;
  activities: Activity[];
  session: Session;
  // Everything logged so far, and the exercises to add mid-workout (#65)
  history: History;
  // The latest earlier session's note for this one (practiceNext)
  lastNextNote?: { date: string; notes: string };
  onUpdateSession: (session: Session) => void;
  onComplete: (session: Session) => void;
  onUpdateActivities?: (activities: Activity[]) => void;
  onSaveExercise: (exercise: Exercise) => void;
  onOpenExercise: (activity: Activity) => void;
  // Adds an exercise to this workout; store saves it with the program (#65)
  onAddActivity?: (activity: Activity, store: boolean) => void;
  // Takes an added exercise with nothing logged back out of this workout
  onRemoveActivity?: (activityId: string) => void;
  onCancel: () => void;
}

const TRACKING_LABELS: Record<Exclude<TrackingType, 'custom'>, string> = {
  'sets-reps-weight': 'Sets × reps × weight',
  duration: 'Timed',
  completion: 'Done / not done',
};

function defaultTrackingType(program: Program): TrackingType {
  switch (program.type) {
    case 'weightlifting':
    case 'gzclp':
      return 'sets-reps-weight';
    case 'skill':
    case 'cardio':
      return 'duration';
    default:
      return 'completion';
  }
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

// Logged enough to count toward Finish: sets, marked done, or skipped (#43)
function isActivityDone(activity: Activity, log: ActivityLog | undefined): boolean {
  if (log?.skipped) return true;
  if (activity.trackingType === 'sets-reps-weight') return (log?.sets?.length || 0) > 0;
  return !!log?.completed;
}

// Marked done or skipped: nothing more to log, so the next exercise opens (#67)
function isClosed(log: ActivityLog | undefined): boolean {
  return !!log?.completed || !!log?.skipped;
}

// Convert Activity[] to RoutineEntry[] for the builder
function activitiesToRoutines(acts: Activity[]): RoutineEntry[] {
  return acts.map(a => ({
    id: a.id,
    name: a.name,
    section: a.section ?? (() => {
      logger.warn('Activity missing section, defaulting to barre', { activityId: a.id, name: a.name });
      return 'barre' as BalletSection;
    })(),
    notes: a.description || '',
    movements: a.movements || [],
    collapsed: false,
  }));
}

// Convert RoutineEntry[] back to Activity[], preserving existing fields
function routinesToActivities(routines: RoutineEntry[], existingActivities: Activity[], programId: string): Activity[] {
  return routines.map(r => {
    const existing = existingActivities.find(a => a.id === r.id);
    if (existing) {
      return {
        ...existing,
        name: r.name,
        description: r.notes || undefined,
        movements: r.movements,
        section: r.section,
      };
    }
    // New routine added during session editing
    return {
      id: r.id,
      name: r.name,
      programId,
      trackingType: 'completion' as const,
      description: r.notes || undefined,
      movements: r.movements,
      section: r.section,
    };
  });
}

export function SessionView({
  program,
  activities,
  session,
  history,
  lastNextNote,
  onUpdateSession,
  onComplete,
  onUpdateActivities,
  onSaveExercise,
  onOpenExercise,
  onAddActivity,
  onRemoveActivity,
  onCancel,
}: SessionViewProps) {
  const [currentActivityIndex, setCurrentActivityIndex] = useState(0);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [notes, setNotes] = useState(session.notes || '');
  const [practiceNext, setPracticeNext] = useState(session.practiceNext || '');
  const [showGlossary, setShowGlossary] = useState(false);
  const [dismissedCarryForward, setDismissedCarryForward] = useState(false);

  const isBallet = program.type === 'ballet';
  // Per-activity note drafts, keyed by activity id; saved into ActivityLog.notes (#34)
  const [activityNotes, setActivityNotes] = useState<Record<string, string>>({});

  // Notes are saved while typing (#33). sessionRef holds the latest saved session so a
  // delayed notes save never overwrites a set logged in the meantime.
  const sessionRef = useRef(session);
  const notesPending = useRef(false);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // For weightlifting
  const [weightText, setWeightText] = useState('0');
  // Last deleted set, for the undo bar; cleared on the next set or exercise switch
  const [deletedSet, setDeletedSet] = useState<{ activityId: string; set: SetLog; index: number } | null>(null);
  const currentWeight = parseWeight(weightText);
  const [currentReps, setCurrentReps] = useState(0);

  // In-session editing
  const [isEditing, setIsEditing] = useState(false);
  const [editRoutines, setEditRoutines] = useState<RoutineEntry[]>([]);

  useEffect(() => {
    if (!isEditing) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setIsEditing(false);
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isEditing]);

  // Exercise reference popover
  const [referenceTarget, setReferenceTarget] = useState<{ id: string; name: string } | null>(null);

  const currentActivity = activities[currentActivityIndex];
  const currentLog = session.activities.find(a => a.activityId === currentActivity?.id);

  // The exercise's earlier logs, from every program that has it
  const past = currentActivity ? pastLogs(currentActivity, history, session.date) : [];
  const suggested = currentActivity && suggestSet(currentActivity, past, program);
  const exercise = isBallet || !currentActivity ? undefined : findExercise(history.exercises, currentActivity);

  // Opening an exercise fills weight and reps from its last set in this session, else as
  // suggestSet says. Never from the exercise shown before.
  useEffect(() => {
    if (!currentActivity || currentActivity.trackingType !== 'sets-reps-weight') return;
    const loggedNow = sessionRef.current.activities.find(a => a.activityId === currentActivity.id)?.sets;
    const { weight, reps } = loggedNow?.[loggedNow.length - 1] ?? suggested!;
    setWeightText(formatWeight(weight));
    setCurrentReps(reps);
  }, [currentActivity?.id]);

  // Fold the note drafts into a session, so every save carries them
  function withNotes(base: Session): Session {
    const logs = [...base.activities];
    for (const [activityId, text] of Object.entries(activityNotes)) {
      const index = logs.findIndex(a => a.activityId === activityId);
      if (index >= 0) {
        logs[index] = { ...logs[index], notes: text || undefined };
      } else if (text) {
        const activity = activities.find(a => a.id === activityId);
        if (activity) logs.push({ activityId, trackingType: activity.trackingType, notes: text });
      }
    }
    return { ...base, activities: logs, notes: notes || undefined, practiceNext: practiceNext || undefined };
  }

  function saveSession(updated: Session) {
    // lastActivityAt: an abandoned workout's time ends here (#66)
    const merged = { ...withNotes(updated), lastActivityAt: new Date().toISOString() };
    sessionRef.current = merged;
    notesPending.current = false;
    onUpdateSession(merged);
  }

  function flushNotes() {
    if (notesPending.current) saveSession(sessionRef.current);
  }

  useEffect(() => {
    if (!notesPending.current) return;
    const timer = window.setTimeout(flushNotes, 600);
    return () => clearTimeout(timer);
  }, [notes, activityNotes, practiceNext]);

  function editSessionNotes(text: string) {
    notesPending.current = true;
    setNotes(text);
  }

  function editPracticeNext(text: string) {
    notesPending.current = true;
    setPracticeNext(text);
  }

  function editActivityNotes(activityId: string, text: string) {
    notesPending.current = true;
    setActivityNotes(prev => ({ ...prev, [activityId]: text }));
  }

  useEffect(() => {
    let interval: number | undefined;
    if (isTimerRunning) {
      interval = window.setInterval(() => {
        setTimerSeconds(s => s + 1);
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isTimerRunning]);

  function toggleTimer() {
    setIsTimerRunning(!isTimerRunning);
  }

  function markActivityComplete() {
    const updatedActivities = [...session.activities];
    const existingIndex = updatedActivities.findIndex(a => a.activityId === currentActivity.id);

    const activityNote = activityNotes[currentActivity.id] ?? currentLog?.notes;
    const log: ActivityLog = {
      activityId: currentActivity.id,
      trackingType: currentActivity.trackingType,
      ...(currentActivity.trackingType === 'completion' && isBallet
        ? {}
        : { duration: Math.floor(timerSeconds / 60) }),
      completed: true,
      ...(activityNote ? { notes: activityNote } : {}),
      ...(currentLog?.added ? { added: true } : {}),
    };

    if (existingIndex >= 0) {
      updatedActivities[existingIndex] = log;
    } else {
      updatedActivities.push(log);
    }

    saveSession({
      ...session,
      activities: updatedActivities,
    });

    // Move to next activity or complete
    if (currentActivityIndex < activities.length - 1) {
      setCurrentActivityIndex(currentActivityIndex + 1);
      setTimerSeconds(0);
      setIsTimerRunning(false);
    }
  }

  // Opens the next exercise after the current one that is neither done nor skipped
  function goToNextOpen(logs: ActivityLog[]) {
    const next = activities.findIndex((a, i) =>
      i > currentActivityIndex && !isClosed(logs.find(l => l.activityId === a.id)));
    if (next >= 0) goToActivity(next);
  }

  // Sets logged: marking the exercise done makes it read-only until Edit (#67)
  function markSetsDone() {
    const updatedLogs = session.activities.map(a =>
      a.activityId === currentActivity.id ? { ...a, completed: true, skipped: undefined } : a);
    saveSession({ ...session, activities: updatedLogs });
    setDeletedSet(null);
    goToNextOpen(updatedLogs);
  }

  // Edit a done exercise: back to in progress
  function reopenActivity() {
    saveSession({
      ...session,
      activities: session.activities.map(a =>
        a.activityId === currentActivity.id ? { ...a, completed: undefined } : a),
    });
  }

  // Add an exercise to this workout (#65): an existing one of the program, or a new one
  const [showAddExercise, setShowAddExercise] = useState(false);
  const [newExerciseName, setNewExerciseName] = useState('');
  const [newExerciseType, setNewExerciseType] = useState<TrackingType>(() => defaultTrackingType(program));
  const [addToPlan, setAddToPlan] = useState(false);
  // Opens the added exercise once the parent passes it in
  const [openOnArrival, setOpenOnArrival] = useState<string | null>(null);
  // The days of an old GZCLP program can't change
  const canAddToPlan = program.type !== 'gzclp';
  const workoutName = workoutOf(history.workouts[program.id] ?? [], session)?.name;
  const programActivities = history.activities[program.id] ?? [];
  // An exercise can be in several workouts of the program: offered once, and not if today has it
  const addable = programActivities.filter((a, i) => !activities.some(x => x.id === a.id)
    && ![...activities, ...programActivities.slice(0, i)].some(x => isSameExercise(x, a)));
  // The user's exercises from other programs, then the library's for lifting programs
  const catalog = buildCatalog(
    history.programs.filter(p => p.id !== program.id),
    history.activities,
    defaultTrackingType(program) === 'sets-reps-weight',
  ).filter(e => ![...programActivities, ...activities].some(a => isSameExercise(a, e.exercise)));
  const suggestions = searchExercises(
    [
      ...addable.map(a => ({ id: a.id, name: a.name, detail: 'This program', add: () => addProgramExercise(a) })),
      ...catalog.map(({ exercise, source }) => ({
        id: exercise.id, name: exercise.name, detail: source ?? 'Library', add: () => addFromCatalog(exercise),
      })),
    ],
    newExerciseName,
    item => item.name,
  );

  useEffect(() => {
    if (!openOnArrival) return;
    const index = activities.findIndex(a => a.id === openOnArrival);
    if (index >= 0) {
      goToActivity(index);
      setOpenOnArrival(null);
    }
  }, [activities, openOnArrival]);

  useEffect(() => {
    if (!showAddExercise) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setShowAddExercise(false);
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showAddExercise]);

  function addExercise(activity: Activity, store: boolean) {
    if (!onAddActivity) return;
    if (!session.activities.some(a => a.activityId === activity.id)) {
      saveSession({
        ...session,
        activities: [...session.activities, { activityId: activity.id, trackingType: activity.trackingType, added: true }],
      });
    }
    onAddActivity(activity, store);
    setOpenOnArrival(activity.id);
    setShowAddExercise(false);
    setNewExerciseName('');
    setAddToPlan(false);
  }

  const planFields = addToPlan ? {} : { adhoc: true };

  function addProgramExercise(activity: Activity) {
    const joinsPlan = !!activity.adhoc && addToPlan;
    addExercise(joinsPlan ? { ...activity, adhoc: undefined } : activity, joinsPlan);
  }

  function addFromCatalog(exercise: Omit<Activity, 'programId'>, trackingType?: TrackingType) {
    addExercise({ ...activityFrom(exercise, program.id, trackingType), ...planFields }, true);
  }

  // A typed name the user already has is that exercise, not a new one
  function addNewExercise() {
    const name = newExerciseName.trim();
    if (!name) return;
    const key = exerciseKey(name);
    const isTyped = (a: Pick<Activity, 'name' | 'trackingType'>) =>
      key !== '' && exerciseKey(a.name) === key && a.trackingType === newExerciseType;

    const open = activities.findIndex(isTyped);
    if (open >= 0) {
      goToActivity(open);
      setShowAddExercise(false);
      setNewExerciseName('');
      return;
    }
    const inProgram = addable.find(isTyped);
    if (inProgram) {
      addProgramExercise(inProgram);
      return;
    }
    // Tracked another way it is a separate activity, still linked to the exercise
    const known = [...programActivities, ...catalog.filter(e => e.source).map(e => e.exercise)]
      .find(a => key !== '' && exerciseKey(a.name) === key);
    if (known) {
      addFromCatalog(known, newExerciseType);
      return;
    }
    addExercise({
      id: `activity_${Date.now()}`,
      name,
      programId: program.id,
      trackingType: newExerciseType,
      ...planFields,
    }, true);
  }

  // An added exercise with nothing logged can be taken back out
  function removeAddedActivity() {
    if (!onRemoveActivity || !currentActivity) return;
    const id = currentActivity.id;
    saveSession({ ...session, activities: session.activities.filter(a => a.activityId !== id) });
    setActivityNotes(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    onRemoveActivity(id);
    setCurrentActivityIndex(i => Math.max(0, Math.min(i, activities.length - 2)));
  }

  function goToActivity(index: number) {
    setCurrentActivityIndex(index);
    setTimerSeconds(0);
    setIsTimerRunning(false);
    setDeletedSet(null);
  }

  // Skips the current exercise so the workout can be finished without it (#43).
  // Notes stay; nothing else is logged. Moves to the next exercise not done yet.
  function skipActivity() {
    const activityNote = activityNotes[currentActivity.id] ?? currentLog?.notes;
    const log: ActivityLog = {
      activityId: currentActivity.id,
      trackingType: currentActivity.trackingType,
      skipped: true,
      ...(activityNote ? { notes: activityNote } : {}),
      ...(currentLog?.added ? { added: true } : {}),
    };
    const exists = session.activities.some(a => a.activityId === currentActivity.id);
    const updatedLogs = exists
      ? session.activities.map(a => (a.activityId === currentActivity.id ? log : a))
      : [...session.activities, log];
    saveSession({ ...session, activities: updatedLogs });
    goToNextOpen(updatedLogs);
  }

  function unskipActivity() {
    saveSession({
      ...session,
      activities: session.activities.map(a =>
        a.activityId === currentActivity.id ? { ...a, skipped: undefined } : a
      ),
    });
  }

  // Replace the current activity's sets, numbering them 1..n
  function saveSets(sets: SetLog[]) {
    const renumbered = sets.map((set, i) => ({ ...set, setNumber: i + 1 }));
    saveSession({
      ...session,
      activities: session.activities.map(a =>
        a.activityId === currentActivity.id ? { ...a, sets: renumbered } : a
      ),
    });
  }

  // Removes a wrongly logged set; the undo bar can put it back (#36)
  function deleteSet(setId: string) {
    const sets = currentLog?.sets || [];
    const index = sets.findIndex(s => s.id === setId);
    if (index < 0) return;
    saveSets(sets.filter(s => s.id !== setId));
    setDeletedSet({ activityId: currentActivity.id, set: sets[index], index });
  }

  function undoDeleteSet() {
    if (!deletedSet || deletedSet.activityId !== currentActivity.id) return;
    const sets = [...(currentLog?.sets || [])];
    sets.splice(deletedSet.index, 0, deletedSet.set);
    saveSets(sets);
    setDeletedSet(null);
  }

  function logSet() {
    // Weight 0 is a bodyweight set; only reps are required
    if (currentReps <= 0) return;
    setDeletedSet(null);

    const updatedActivities = [...session.activities];
    const existingIndex = updatedActivities.findIndex(a => a.activityId === currentActivity.id);

    const targetReps = targetOf(currentActivity)?.reps;
    const newSet: SetLog = {
      id: `set_${Date.now()}`,
      setNumber: (currentLog?.sets?.length || 0) + 1,
      weight: currentWeight,
      reps: currentReps,
      isWarmup: false,
      ...(targetReps ? { targetReps } : {}),
      timestamp: new Date().toISOString(),
    };

    if (existingIndex >= 0) {
      const existing = updatedActivities[existingIndex];
      updatedActivities[existingIndex] = {
        ...existing,
        sets: [...(existing.sets || []), newSet],
        skipped: undefined,
      };
    } else {
      updatedActivities.push({
        activityId: currentActivity.id,
        trackingType: 'sets-reps-weight',
        sets: [newSet],
      });
    }

    saveSession({
      ...session,
      activities: updatedActivities,
    });
  }

  function handleFinish() {
    notesPending.current = false;
    // A workout left open (e.g. continued the next day) ends at its last logged activity (#66)
    const end = workoutEnd(session, new Date());
    const base = withNotes(session);
    const completedSession: Session = {
      ...base,
      // Finishing closes every exercise that logged sets (#67)
      activities: base.activities.map(a => ((a.sets?.length ?? 0) > 0 ? { ...a, completed: true } : a)),
      status: 'completed',
      endTime: end.toISOString(),
      duration: durationMinutes(session, end),
    };
    onComplete(completedSession);
  }

  function handleBack() {
    flushNotes();
    onCancel();
  }

  function openEditMode() {
    setEditRoutines(activitiesToRoutines(activities));
    setIsEditing(true);
  }

  function handleSaveEdits() {
    if (onUpdateActivities) {
      const updated = routinesToActivities(editRoutines, activities, program.id);
      onUpdateActivities(updated);

      // If current activity was removed, reset to first
      const currentId = currentActivity?.id;
      if (currentId && !editRoutines.find(r => r.id === currentId)) {
        setCurrentActivityIndex(0);
      }
    }
    setIsEditing(false);
  }

  const allActivitiesComplete = activities.every(activity =>
    isActivityDone(activity, session.activities.find(a => a.activityId === activity.id)));
  const currentSkipped = !!currentLog?.skipped;
  const currentDone = currentActivity ? isActivityDone(currentActivity, currentLog) : false;
  const currentMarkedDone = !!currentLog?.completed;
  const canRemoveCurrent = !!currentLog?.added && !hasResult(currentLog) && !!onRemoveActivity;
  const nextNoteLabel = isBallet ? 'Practice next week' : 'Note for next workout';

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <button onClick={handleBack} className="p-2 hover:bg-gray-100 rounded-lg" aria-label="Back">
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div>
                <h1 className="text-xl font-bold text-gray-900">{program.name}</h1>
                <p className="text-sm text-gray-500">
                  {workoutName && `${workoutName} · `}
                  {isBallet ? 'Routine' : 'Activity'} {currentActivityIndex + 1} of {activities.length}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {isBallet && (
                <button
                  onClick={() => setShowGlossary(true)}
                  className="p-2 text-purple-500 hover:bg-purple-50 rounded-lg transition-colors"
                  title="Movement glossary"
                >
                  <BookOpen className="w-5 h-5" />
                </button>
              )}
              <button
                onClick={handleFinish}
                disabled={!allActivitiesComplete}
                className="px-4 py-2 bg-green-500 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-green-600 transition-colors"
              >
                Finish
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto p-4">
        {/* Carry-forward notes from last session */}
        {lastNextNote && !dismissedCarryForward && (
          <div className={`mb-4 border rounded-lg p-4 ${isBallet ? 'bg-purple-50 border-purple-200' : 'bg-amber-50 border-amber-200'}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex-1">
                <h3 className={`text-sm font-semibold uppercase tracking-wide mb-1 ${isBallet ? 'text-purple-800' : 'text-amber-900'}`}>
                  {isBallet ? 'From last class' : 'From last workout'}
                  <span className="font-normal normal-case tracking-normal"> · {shortDate(lastNextNote.date)}</span>
                </h3>
                <p className={`text-sm whitespace-pre-wrap ${isBallet ? 'text-purple-700' : 'text-amber-900'}`}>{lastNextNote.notes}</p>
              </div>
              <button
                onClick={() => setDismissedCarryForward(true)}
                className="text-gray-400 hover:text-gray-600 text-lg leading-none p-1"
                aria-label={isBallet ? 'Dismiss last class note' : 'Dismiss last workout note'}
              >
                &times;
              </button>
            </div>
          </div>
        )}

        {/* Activity Tabs */}
        <div className="flex gap-2 mb-4 overflow-x-auto pb-2">
          {activities.map((activity, index) => {
            const log = session.activities.find(a => a.activityId === activity.id);
            const isSkipped = !!log?.skipped;
            // Done = marked done (#67); sets logged but not marked = in progress
            const isComplete = !isSkipped && !!log?.completed;
            const isStarted = !isSkipped && !isComplete && hasResult(log);

            return (
              <button
                key={activity.id}
                onClick={() => goToActivity(index)}
                title={isStarted ? 'In progress' : undefined}
                className={`px-3 py-2 rounded-lg whitespace-nowrap transition-colors ${
                  index === currentActivityIndex
                    ? isBallet ? 'bg-purple-500 text-white' : 'bg-blue-500 text-white'
                    : isComplete
                      ? 'bg-green-100 text-green-700'
                      : isSkipped
                        ? 'bg-gray-100 text-gray-400 line-through'
                        : isStarted
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-gray-100 text-gray-700'
                }`}
              >
                {activity.name}
                {isComplete && ' ✓'}
                {isStarted && <span aria-hidden="true"> •</span>}
                {isSkipped && <span className="sr-only"> (skipped)</span>}
              </button>
            );
          })}
          {onAddActivity && !isBallet && (
            <button
              onClick={() => setShowAddExercise(true)}
              className="flex items-center gap-1 px-3 py-2 rounded-lg whitespace-nowrap border border-dashed border-gray-300 text-gray-600 hover:bg-gray-100"
            >
              <ListPlus className="w-4 h-4" />
              Add exercise
            </button>
          )}
        </div>

        {currentActivity && (
          <div className="bg-white rounded-lg border border-gray-200 p-4 sm:p-6">
            {/* Routine header with edit button */}
            <div className="flex items-center justify-between mb-4">
              <div className="min-w-0">
                <h2 className="text-xl font-semibold text-gray-900">
                  {currentActivity.name}
                </h2>
                {describeTarget(currentActivity) && (
                  <p className="text-sm text-gray-500">{describeTarget(currentActivity)}</p>
                )}
              </div>
              <div className="flex items-center gap-1">
              {exercise && (
                <button
                  onClick={() => onOpenExercise(currentActivity)}
                  className="p-2 text-gray-500 hover:text-blue-600 hover:bg-gray-100 rounded-lg transition-colors"
                  aria-label={`All workouts with ${currentActivity.name}`}
                  title="All workouts with this exercise"
                >
                  <TrendingUp className="w-4 h-4" />
                </button>
              )}
              {canRemoveCurrent && (
                <button
                  onClick={removeAddedActivity}
                  className="flex items-center gap-1 px-2 py-1.5 text-sm text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                  title="Remove from this workout"
                >
                  <X className="w-4 h-4" />
                  <span>Remove</span>
                </button>
              )}
              {!currentDone && (
                <button
                  onClick={skipActivity}
                  className="flex items-center gap-1 px-2 py-1.5 text-sm text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                  title={isBallet ? 'Skip routine' : 'Skip exercise'}
                >
                  <SkipForward className="w-4 h-4" />
                  <span>Skip</span>
                </button>
              )}
              {isBallet && onUpdateActivities && (
                <button
                  onClick={openEditMode}
                  className="p-2 text-gray-400 hover:text-purple-500 rounded-lg hover:bg-purple-50 transition-colors"
                  title="Edit routines"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              )}
              </div>
            </div>

            {currentSkipped && (
              <div role="status" className="mb-4 flex items-center justify-between gap-2 px-3 py-2 text-sm bg-gray-100 text-gray-700 rounded-lg">
                <span>Skipped in this workout</span>
                <button
                  onClick={unskipActivity}
                  className="flex items-center gap-1 px-2 py-1 font-semibold text-blue-600 hover:text-blue-800"
                >
                  <Undo2 className="w-4 h-4" />
                  Undo skip
                </button>
              </div>
            )}

            {/* Ballet routine tracking */}
            {currentActivity.trackingType === 'completion' && isBallet && (
              <div className="space-y-4">
                {/* Movements list with reference buttons */}
                {currentActivity.movements && currentActivity.movements.length > 0 && (
                  <div className="rounded-lg border border-gray-200 overflow-hidden">
                    <h3 className="text-xs font-semibold text-purple-600 uppercase tracking-wide px-4 py-2 bg-purple-50 border-b border-purple-100">
                      Movements
                    </h3>
                    <div className="divide-y divide-gray-100">
                      {currentActivity.movements.map((mv, idx) => (
                        <div key={`${mv.id}-${idx}`} className="flex items-center gap-3 px-4 py-2">
                          <span className="text-xs text-gray-300 w-4 text-right flex-shrink-0">{idx + 1}</span>
                          <span className="flex-1 text-sm text-gray-800">{mv.name}</span>
                          <button
                            onClick={() => setReferenceTarget({ id: getBaseExerciseId(mv.id), name: mv.name })}
                            className="p-1 text-gray-300 hover:text-purple-500 flex-shrink-0"
                            title="Reference"
                          >
                            <Video className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Routine notes (from setup) */}
                {currentActivity.description && (
                  <div className="p-3 bg-purple-50 rounded-lg border border-purple-100">
                    <h3 className="text-xs font-semibold text-purple-600 uppercase tracking-wide mb-1">
                      Notes
                    </h3>
                    <p className="text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">
                      {currentActivity.description}
                    </p>
                  </div>
                )}

                {currentLog?.completed ? (
                  <DoneBar label="Completed" onEdit={reopenActivity} />
                ) : (
                  <button
                    onClick={markActivityComplete}
                    className="w-full flex items-center justify-center gap-2 py-3 bg-purple-500 text-white rounded-lg hover:bg-purple-600 transition-colors"
                  >
                    <Check className="w-5 h-5" />
                    Mark as Done
                  </button>
                )}
              </div>
            )}

            {/* Duration-based tracking (timer) */}
            {(currentActivity.trackingType === 'duration' || (currentActivity.trackingType === 'completion' && !isBallet)) && currentMarkedDone && (
              <DoneBar
                label={`Done${currentLog?.duration ? ` · ${currentLog.duration} min` : ''}`}
                onEdit={reopenActivity}
              />
            )}
            {(currentActivity.trackingType === 'duration' || (currentActivity.trackingType === 'completion' && !isBallet)) && !currentMarkedDone && (
              <div className="space-y-6">
                <div className="text-center">
                  <div className="text-5xl font-mono font-bold text-gray-900 mb-4">
                    {formatDuration(timerSeconds)}
                  </div>
                  {currentActivity.targetDuration && (
                    <p className="text-sm text-gray-500">
                      Target: {currentActivity.targetDuration} min
                    </p>
                  )}
                </div>

                <div className="flex justify-center gap-4">
                  <button
                    onClick={toggleTimer}
                    className={`flex items-center gap-2 px-6 py-3 rounded-lg text-white transition-colors ${
                      isTimerRunning
                        ? 'bg-yellow-500 hover:bg-yellow-600'
                        : 'bg-blue-500 hover:bg-blue-600'
                    }`}
                  >
                    {isTimerRunning ? (
                      <>
                        <Pause className="w-5 h-5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="w-5 h-5" />
                        {timerSeconds > 0 ? 'Resume' : 'Start'}
                      </>
                    )}
                  </button>

                  <button
                    onClick={markActivityComplete}
                    className="flex items-center gap-2 px-6 py-3 bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors"
                  >
                    <Check className="w-5 h-5" />
                    Done
                  </button>
                </div>
              </div>
            )}

            {exercise && (
              <ExerciseCues
                key={currentActivity.id}
                cues={exercise.cues}
                onSave={(cues) => onSaveExercise({ ...exercise, cues: cues || undefined })}
              />
            )}

            {/* The exercise's plan (e.g. a workout Claude planned: sets, reps, weight) */}
            {!isBallet && currentActivity.description && (
              <div className="mb-4 p-3 bg-blue-50 rounded-lg border border-blue-100">
                <h3 className="text-xs font-semibold text-blue-700 uppercase tracking-wide mb-1">Plan</h3>
                <p className="text-sm text-gray-800 whitespace-pre-wrap">{currentActivity.description}</p>
              </div>
            )}

            {/* Sets/Reps/Weight tracking */}
            {currentActivity.trackingType === 'sets-reps-weight' && (
              <div className="space-y-6">
                {/* Logged sets */}
                {currentLog?.sets && currentLog.sets.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-gray-500 uppercase">Logged Sets</h3>
                    {currentLog.sets.map((set) => (
                      <div
                        key={set.id}
                        className="flex items-center gap-2 pl-3 pr-1 py-1 bg-gray-50 rounded-lg"
                      >
                        <span className="text-sm text-gray-500">Set {set.setNumber}</span>
                        <span className="flex-1 text-right font-medium">
                          {formatSetWeight(set.weight)} × {set.reps} reps
                        </span>
                        {currentMarkedDone ? (
                          <span className="w-8" aria-hidden="true" />
                        ) : (
                          <button
                            onClick={() => deleteSet(set.id)}
                            className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                            aria-label={`Delete set ${set.setNumber}`}
                            title="Delete set"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {deletedSet?.activityId === currentActivity.id && (
                  <div role="status" className="flex items-center justify-between gap-2 px-3 py-2 text-sm bg-gray-800 text-white rounded-lg">
                    <span>
                      Deleted {formatSetWeight(deletedSet.set.weight)} × {deletedSet.set.reps} reps
                    </span>
                    <button
                      onClick={undoDeleteSet}
                      className="px-2 py-1 font-semibold text-blue-300 hover:text-blue-200"
                    >
                      Undo
                    </button>
                  </div>
                )}

                {currentMarkedDone && <DoneBar label="Done" onEdit={reopenActivity} />}

                {/* Input new set; hidden once the exercise is marked done (#67) */}
                {!currentMarkedDone && (
                <div className="p-4 bg-gray-50 rounded-lg space-y-4">
                  <h3 className="text-sm font-semibold text-gray-500 uppercase">
                    Log Set {(currentLog?.sets?.length || 0) + 1}
                  </h3>

                  {/* Stacked on phones so weight and reps each get the full width (#21) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="min-w-0">
                      <label htmlFor="set-weight" className="block text-sm text-gray-600 mb-1">Weight (lbs)</label>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => setWeightText(formatWeight(Math.max(0, currentWeight - 5)))}
                          className="p-3 sm:p-2 flex-shrink-0 bg-white border border-gray-300 rounded hover:bg-gray-50"
                          aria-label="Decrease weight"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <input
                          id="set-weight"
                          type="text"
                          inputMode="decimal"
                          value={weightText}
                          onChange={(e) => {
                            const text = sanitizeWeightInput(e.target.value);
                            if (text !== null) setWeightText(text);
                          }}
                          onFocus={(e) => e.target.select()}
                          aria-describedby="set-weight-hint"
                          className="min-w-0 w-full flex-1 p-2 border border-gray-300 rounded text-center"
                        />
                        <button
                          onClick={() => setWeightText(formatWeight(currentWeight + 5))}
                          className="p-3 sm:p-2 flex-shrink-0 bg-white border border-gray-300 rounded hover:bg-gray-50"
                          aria-label="Increase weight"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                      <p id="set-weight-hint" className="mt-1 text-xs text-gray-500">0 for bodyweight</p>
                    </div>

                    <div className="min-w-0">
                      <label htmlFor="set-reps" className="block text-sm text-gray-600 mb-1">Reps</label>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => setCurrentReps(Math.max(0, currentReps - 1))}
                          className="p-3 sm:p-2 flex-shrink-0 bg-white border border-gray-300 rounded hover:bg-gray-50"
                          aria-label="Decrease reps"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <input
                          id="set-reps"
                          type="number"
                          inputMode="numeric"
                          value={currentReps}
                          onChange={(e) => setCurrentReps(parseInt(e.target.value) || 0)}
                          onFocus={(e) => e.target.select()}
                          className="min-w-0 w-full flex-1 p-2 border border-gray-300 rounded text-center"
                        />
                        <button
                          onClick={() => setCurrentReps(currentReps + 1)}
                          className="p-3 sm:p-2 flex-shrink-0 bg-white border border-gray-300 rounded hover:bg-gray-50"
                          aria-label="Increase reps"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {suggested?.from && !currentLog?.sets?.length && (
                    <p className="text-xs text-gray-500">
                      Last: {formatSetWeight(suggested.from.set.weight)} × {suggested.from.set.reps}
                      {' · '}{shortDate(suggested.from.session.date)}
                      {suggested.from.programName && ` · ${suggested.from.programName}`}
                    </p>
                  )}

                  <button
                    onClick={logSet}
                    disabled={currentReps <= 0}
                    className="w-full py-3 bg-blue-500 text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-600 transition-colors"
                  >
                    Log Set ({formatSetWeight(currentWeight)} × {currentReps} reps)
                  </button>
                  {(currentLog?.sets?.length ?? 0) > 0 && (
                    <button
                      onClick={markSetsDone}
                      className="w-full flex items-center justify-center gap-2 py-3 bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors"
                    >
                      <Check className="w-5 h-5" />
                      Mark exercise done
                    </button>
                  )}
                </div>
                )}
              </div>
            )}

            {/* Notes for this activity in this session (#34); last time's notes above (#67) */}
            <div className="mt-6">
              <PastNotes key={currentActivity.id} past={past} date={session.date} />
              <label
                htmlFor="activity-notes"
                className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1"
              >
                {isBallet ? 'Routine notes' : 'Exercise notes'}
              </label>
              <textarea
                id="activity-notes"
                value={activityNotes[currentActivity.id] ?? currentLog?.notes ?? ''}
                onChange={(e) => editActivityNotes(currentActivity.id, e.target.value)}
                placeholder={isBallet
                  ? 'How did it feel? Any corrections from the teacher?'
                  : 'Form cues, how it felt, machine settings...'}
                className={`w-full p-3 text-sm border border-gray-200 rounded-lg resize-y min-h-[5rem] focus:ring-2 ${
                  isBallet ? 'focus:ring-purple-500 focus:border-purple-500' : 'focus:ring-blue-500 focus:border-blue-500'
                }`}
                rows={4}
              />
            </div>
          </div>
        )}

        {/* Session notes */}
        <div className="mt-4 bg-white rounded-lg border border-gray-200 p-4">
          <label htmlFor="session-notes" className="block text-sm font-semibold text-gray-500 uppercase mb-2">
            Session notes (optional)
          </label>
          <textarea
            id="session-notes"
            value={notes}
            onChange={(e) => editSessionNotes(e.target.value)}
            placeholder="How did it go?"
            className="w-full h-[50vh] min-h-[8rem] p-3 border border-gray-300 rounded-lg resize-y"
          />
        </div>

        {/* Note for the next session of this program; shown at its top (#67) */}
        <div className={`mt-4 bg-white rounded-lg border p-4 ${isBallet ? 'border-purple-200' : 'border-gray-200'}`}>
          <label htmlFor="next-note" className={`block text-sm font-semibold uppercase mb-2 ${isBallet ? 'text-purple-600' : 'text-gray-500'}`}>
            {nextNoteLabel}
          </label>
          <textarea
            id="next-note"
            value={practiceNext}
            onChange={(e) => editPracticeNext(e.target.value)}
            placeholder={isBallet
              ? 'What do you want to work on next time? e.g. pas de bourrée transitions, spotting for turns...'
              : 'Anything to remember next time? e.g. squat +5 lbs, bench felt heavy'}
            className={`w-full p-3 border border-gray-300 rounded-lg resize-y focus:ring-2 ${
              isBallet ? 'focus:ring-purple-500 focus:border-purple-500' : 'focus:ring-blue-500 focus:border-blue-500'
            }`}
            rows={3}
          />
        </div>
      </div>

      {showGlossary && <BalletGlossary onClose={() => setShowGlossary(false)} />}

      {/* Add exercise (#65) */}
      {showAddExercise && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50" onClick={(e) => { if (e.target === e.currentTarget) setShowAddExercise(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="add-exercise-title" className="bg-white rounded-t-2xl sm:rounded-2xl w-full sm:max-w-md max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-gray-200">
              <h3 id="add-exercise-title" className="text-lg font-semibold">Add exercise</h3>
              <button onClick={() => setShowAddExercise(false)} className="p-1 hover:bg-gray-100 rounded-lg" aria-label="Close add exercise">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto flex-1">
              <form
                className="p-4 space-y-3"
                onSubmit={(e) => { e.preventDefault(); addNewExercise(); }}
              >
                <div>
                  <label htmlFor="new-exercise-name" className="block text-sm text-gray-600 mb-1">Name</label>
                  <input
                    id="new-exercise-name"
                    value={newExerciseName}
                    onChange={(e) => setNewExerciseName(e.target.value)}
                    placeholder="Search your exercises or type a new one"
                    className="w-full p-2 border border-gray-300 rounded-lg"
                    autoComplete="off"
                    autoFocus={suggestions.length === 0}
                  />
                </div>
                <ExercisePicker items={suggestions} onPick={id => suggestions.find(x => x.id === id)?.add()} />
                <div>
                  <label htmlFor="new-exercise-type" className="block text-sm text-gray-600 mb-1">Tracking</label>
                  <select
                    id="new-exercise-type"
                    value={newExerciseType}
                    onChange={(e) => setNewExerciseType(e.target.value as TrackingType)}
                    className="w-full p-2 border border-gray-300 rounded-lg bg-white"
                  >
                    {Object.entries(TRACKING_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </div>
                {canAddToPlan && (
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={addToPlan} onChange={(e) => setAddToPlan(e.target.checked)} />
                    Also add to every future {workoutName ?? 'workout'} of {program.name}
                  </label>
                )}
                <button
                  type="submit"
                  disabled={!newExerciseName.trim()}
                  className="w-full py-2.5 bg-blue-500 text-white rounded-lg hover:bg-blue-600 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Add to this workout
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Edit Routine Modal */}
      {isEditing && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50" onClick={(e) => { if (e.target === e.currentTarget) setIsEditing(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="edit-routines-title" className="bg-white rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-gray-200">
              <h3 id="edit-routines-title" className="text-lg font-semibold">Edit Routines</h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsEditing(false)}
                  className="px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveEdits}
                  className="px-3 py-1.5 text-sm bg-purple-500 text-white rounded-lg hover:bg-purple-600 transition-colors"
                >
                  Save
                </button>
              </div>
            </div>
            <div className="overflow-y-auto flex-1 p-4">
              <RoutineBuilder
                routines={editRoutines}
                onRoutinesChange={setEditRoutines}
                compact
              />
            </div>
          </div>
        </div>
      )}

      {/* Exercise Reference Popover */}
      {referenceTarget && (
        <ExerciseReferencePopover
          exerciseId={referenceTarget.id}
          exerciseName={referenceTarget.name}
          onClose={() => setReferenceTarget(null)}
        />
      )}
    </div>
  );
}

// A done exercise: read-only until Edit puts it back in progress (#67)
function DoneBar({ label, onEdit }: { label: string; onEdit: () => void }) {
  return (
    <div role="status" className="flex items-center justify-between gap-2 px-3 py-2 bg-green-50 text-green-700 rounded-lg">
      <span className="flex items-center gap-2 font-medium">
        <Check className="w-5 h-5" />
        {label}
      </span>
      <button
        onClick={onEdit}
        className="flex items-center gap-1 px-2 py-1 text-sm font-semibold text-blue-600 hover:text-blue-800"
      >
        <Pencil className="w-4 h-4" />
        Edit
      </button>
    </div>
  );
}
